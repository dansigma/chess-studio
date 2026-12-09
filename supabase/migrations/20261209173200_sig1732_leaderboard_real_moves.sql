-- SIG-1732: the course leaderboard counts only real moves of the course.
--
-- `course_move_progress.data` is written directly by the signed-in user, so
-- the leaderboard used to trust the move keys in `data -> 'lines'`: a user
-- could invent thousands of keys with a high review level and top the board.
-- The fix validates every counted key against the course itself: for each
-- line in scope, `private.course_line_move_keys` replays the line's PGN
-- (the same main-line student moves the client indexes in
-- `prepareCourseMoves`) and produces the legitimate keys; the leaderboard
-- joins the user's keys against that set per line. Forged keys — invented
-- strings, or a real position with an invented move — match nothing and
-- score zero. Legitimate keys are reproduced exactly (key = `<fenKey
-- before the move>:<uci>`), so honest progress scores exactly as before.
--
-- Replay rules mirror the client (`importPgn` + `lessonFrames`):
--   * main line only (variation contents are skipped); comments, NAGs,
--     move numbers, tags and results are ignored;
--   * the first frame's FEN is the `[FEN "..."]` header verbatim (or the
--     standard start); later frames use chess.js-canonical FENs — in
--     particular the en-passant field is printed only when an en-passant
--     capture is actually legal, and castling rights are sanitized
--     against the pieces on their home squares at load;
--   * a custom start (placement+side different from the standard start)
--     makes the side to move the student, otherwise the course color is;
--   * null moves (`--`, `Z0`, `0000`) keep the board, flip the side and
--     use UCI `0000`; an unresolvable/illegal SAN stops the line, keeping
--     the prefix already replayed (like the client's import warnings).

-- Is `p_file`/`p_rank` (file 0-7 = a-h, rank 0-7 = rank 1-8) attacked by
-- the given color on `p_board` (64 entries, rank-major from rank 1)?
-- Pseudo-legal attack test used only to judge en-passant pins and to
-- disambiguate pseudo-legal piece candidates.
create function private.square_is_attacked(
  p_board text[], p_file integer, p_rank integer, p_by_white boolean
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_piece text;
  v_df integer;
  v_dr integer;
  v_step_f integer;
  v_step_r integer;
  v_f integer;
  v_r integer;
  v_i integer;
  v_blocked boolean;
  v_knights constant integer[][] := array[
    array[1, 2], array[2, 1], array[2, -1], array[1, -2],
    array[-1, -2], array[-2, -1], array[-2, 1], array[-1, 2]];
  v_rays constant integer[][] := array[
    array[1, 0], array[-1, 0], array[0, 1], array[0, -1],
    array[1, 1], array[1, -1], array[-1, 1], array[-1, -1]];
  -- Piece chars for the attacking color (hoisted: CASE inside an IF
  -- condition would confuse the PL/pgSQL parser).
  v_pawn text := case when p_by_white then 'P' else 'p' end;
  v_knight text := case when p_by_white then 'N' else 'n' end;
  v_king text := case when p_by_white then 'K' else 'k' end;
  v_rook text := case when p_by_white then 'R' else 'r' end;
  v_bishop text := case when p_by_white then 'B' else 'b' end;
  v_queen text := case when p_by_white then 'Q' else 'q' end;
begin
  -- Pawns: a white pawn attacks from one rank below the target, black above.
  v_r := p_rank + case when p_by_white then -1 else 1 end;
  if v_r between 0 and 7 then
    foreach v_f in array array[p_file - 1, p_file + 1] loop
      if v_f between 0 and 7 and p_board[v_r * 8 + v_f + 1] = v_pawn then
        return true;
      end if;
    end loop;
  end if;
  -- Knights.
  for v_i in 1..array_length(v_knights, 1) loop
    v_df := v_knights[v_i][1];
    v_dr := v_knights[v_i][2];
    v_f := p_file + v_df;
    v_r := p_rank + v_dr;
    if v_f between 0 and 7 and v_r between 0 and 7
      and p_board[v_r * 8 + v_f + 1] = v_knight then
      return true;
    end if;
  end loop;
  -- King.
  for v_df in -1..1 loop
    for v_dr in -1..1 loop
      continue when v_df = 0 and v_dr = 0;
      v_f := p_file + v_df;
      v_r := p_rank + v_dr;
      if v_f between 0 and 7 and v_r between 0 and 7
        and p_board[v_r * 8 + v_f + 1] = v_king then
        return true;
      end if;
    end loop;
  end loop;
  -- Sliders: orthogonal rays are attacked by R/Q, diagonal rays by B/Q.
  for v_i in 1..array_length(v_rays, 1) loop
    v_step_f := v_rays[v_i][1];
    v_step_r := v_rays[v_i][2];
    v_f := p_file + v_step_f;
    v_r := p_rank + v_step_r;
    v_blocked := false;
    while v_f between 0 and 7 and v_r between 0 and 7 and not v_blocked loop
      v_piece := p_board[v_r * 8 + v_f + 1];
      if v_piece <> '' then
        if v_step_f = 0 or v_step_r = 0 then
          if v_piece = v_rook or v_piece = v_queen then
            return true;
          end if;
        else
          if v_piece = v_bishop or v_piece = v_queen then
            return true;
          end if;
        end if;
        v_blocked := true;
      end if;
      v_f := v_f + v_step_f;
      v_r := v_r + v_step_r;
    end loop;
  end loop;
  return false;
end;
$$;

-- The legitimate student-move keys of one line, in main-line order.
-- `p_student_color` is the course color ('white'/'black'); a custom start
-- overrides it with the side to move, mirroring `lineStudentColor`.
create function private.course_line_move_keys(pgn text, p_student_color text)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_pgn text := coalesce(pgn, '');
  v_fields text[];
  v_start_fen text;
  v_board text[] := array_fill(''::text, array[64]);
  v_side text;
  v_student text;
  v_castle text := '';
  v_first_prefix text;
  v_is_first boolean := true;
  v_ep_file integer;
  v_ep_rank integer;
  v_keys text[] := '{}';
  v_started boolean := false;
  v_depth integer := 0;
  -- per-token scratch
  v_token text;
  v_san text;
  v_match text[];
  v_failed boolean := false;
  v_from_file integer;
  v_from_rank integer;
  v_to_file integer;
  v_to_rank integer;
  v_piece text;
  v_captured text;
  v_promo text;
  v_uci text;
  v_ep_capture boolean := false;
  v_is_castle boolean := false;
  v_is_null boolean := false;
  v_kingside boolean;
  v_rook_from integer;
  v_rook_to integer;
  v_candidate integer[] := '{}';
  v_legal integer[] := '{}';
  v_index integer;
  v_chosen integer;
  v_df integer;
  v_dr integer;
  v_step_f integer;
  v_step_r integer;
  v_clear boolean;
  v_sim text[];
  -- prefix generation scratch
  v_placement text;
  v_row text;
  v_empty integer;
  v_r integer;
  v_f integer;
  v_prefix text;
  v_ep_field text;
  v_pushed_rank integer;
begin
  -- ------------------------------------------------------------ start FEN
  v_start_fen := coalesce(
    (regexp_match(v_pgn, '(?m)^\s*\[FEN\s+"([^"]+)"\]'))[1],
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
  );
  v_fields := regexp_split_to_array(btrim(v_start_fen), '\s+');
  if coalesce(array_length(v_fields, 1), 0) < 4 or v_fields[2] not in ('w', 'b') then
    return '{}';
  end if;
  v_side := v_fields[2];
  v_first_prefix := v_fields[1] || ' ' || v_fields[2] || ' ' || v_fields[3] || ' ' || v_fields[4];
  if v_fields[1] || ' ' || v_fields[2]
      = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w' then
    v_student := case when p_student_color = 'black' then 'b' else 'w' end;
  else
    v_student := v_side;
  end if;

  -- Placement into the board array (rank-major from rank 1).
  declare
    v_rows text[] := string_to_array(v_fields[1], '/');
    v_row_text text;
    v_char text;
  begin
    if coalesce(array_length(v_rows, 1), 0) <> 8 then
      return '{}';
    end if;
    for i in 1..8 loop
      v_r := 8 - i;
      v_f := 0;
      v_row_text := v_rows[i];
      for j in 1..char_length(v_row_text) loop
        v_char := substr(v_row_text, j, 1);
        if v_char ~ '[1-8]' then
          v_f := v_f + v_char::integer;
        elsif v_char ~ '[PNBRQKpnbrqk]' then
          if v_f > 7 then
            return '{}';
          end if;
          v_board[v_r * 8 + v_f + 1] := v_char;
          v_f := v_f + 1;
        else
          return '{}';
        end if;
      end loop;
      if v_f <> 8 then
        return '{}';
      end if;
    end loop;
  end;

  -- Castling rights, sanitized like chess.js load: a right stands only
  -- with the king and rook on their home squares.
  if v_fields[3] like '%K%' and v_board[5] = 'K' and v_board[8] = 'R' then v_castle := v_castle || 'K'; end if;
  if v_fields[3] like '%Q%' and v_board[5] = 'K' and v_board[1] = 'R' then v_castle := v_castle || 'Q'; end if;
  if v_fields[3] like '%k%' and v_board[61] = 'k' and v_board[64] = 'r' then v_castle := v_castle || 'k'; end if;
  if v_fields[3] like '%q%' and v_board[61] = 'k' and v_board[57] = 'r' then v_castle := v_castle || 'q'; end if;

  -- Raw en-passant square from the header (canonicalized only when a
  -- later prefix is printed).
  if v_fields[4] ~ '^[a-h][1-8]$' then
    v_ep_file := ascii(substr(v_fields[4], 1, 1)) - 97;
    v_ep_rank := substr(v_fields[4], 2, 1)::integer - 1;
  end if;

  -- ------------------------------------------------------------- movetext
  for v_token in
    select match[1]
    from regexp_matches(v_pgn,
      '(?m)(^%[^\r\n]*|^\s*\[[A-Za-z0-9_]+\s+"(?:[^"\\]|\\.)*"\s*\]|\{[^}]*\}|;[^\r\n]*|[()]|\$[0-9]+|[0-9]+\.+|[^\s.{}();$]+)', 'g'
    ) as match
  loop
    if v_token = '(' then
      v_depth := v_depth + 1;
      continue;
    elsif v_token = ')' then
      v_depth := greatest(v_depth - 1, 0);
      continue;
    end if;
    continue when v_depth > 0;
    continue when left(v_token, 1) in ('{', ';', '%', '$');
    if left(v_token, 1) = '[' then
      -- Tag block: headers before the first move; a later tag block is
      -- the next game, whose moves are not part of this line.
      exit when v_started;
      continue;
    end if;
    continue when v_token ~ '^[0-9]+\.+$';

    v_san := regexp_replace(v_token, '[+#?!]+$', '');
    v_failed := false;
    v_ep_capture := false;
    v_is_castle := false;
    v_is_null := false;
    v_promo := null;
    v_captured := null;

    if v_san in ('--', 'Z0', '0000') then
      v_is_null := true;
      v_uci := '0000';
    elsif v_san !~ '^(?:[KQRBN]?[a-h1-8]{0,2}x?[a-h][1-8](?:=?[QRBN])?|[O0]-[O0](?:-[O0])?)$' then
      -- Not SAN-shaped: a result such as 1-0 is ignored, but a garbled
      -- move token stops the line, like an illegal SAN in the client.
      continue when left(v_san, 1) !~ '[A-Za-z]';
      v_failed := true;
    end if;
    v_started := true;

    if v_is_null then
      null; -- board unchanged; handled by the emit/apply flow below
    elsif v_san in ('O-O', '0-0', 'O-O-O', '0-0-0') then
      v_is_castle := true;
      v_kingside := v_san in ('O-O', '0-0');
      v_from_rank := case when v_side = 'w' then 0 else 7 end;
      v_to_rank := v_from_rank;
      v_from_file := 4;
      v_to_file := case when v_kingside then 6 else 2 end;
      v_rook_from := (case when v_kingside then 7 else 0 end) + v_from_rank * 8 + 1;
      v_rook_to := (case when v_kingside then 5 else 3 end) + v_from_rank * 8 + 1;
      v_piece := case when v_side = 'w' then 'K' else 'k' end;
      if v_board[v_from_rank * 8 + v_from_file + 1] <> v_piece
        or v_board[v_rook_from] <> (case when v_side = 'w' then 'R' else 'r' end) then
        v_failed := true;
      end if;
    elsif v_san ~ '^[a-h]' then
      -- Pawn move: [from-file] x target [=promo]
      v_match := regexp_match(v_san, '^([a-h])?(x)?([a-h][1-8])(?:=?([QRBN]))?$');
      if v_match is null then
        v_failed := true;
      else
        v_to_file := ascii(substr(v_match[3], 1, 1)) - 97;
        v_to_rank := substr(v_match[3], 2, 1)::integer - 1;
        v_promo := v_match[4];
        v_piece := case when v_side = 'w' then 'P' else 'p' end;
        v_df := case when v_side = 'w' then -1 else 1 end; -- rank offset from target to the pawn
        if v_match[2] is not null then
          -- Capture: the pawn stands one rank behind the target, on the
          -- file the SAN names.
          v_from_file := case when v_match[1] is null then -1
            else ascii(v_match[1]) - 97 end;
          v_from_rank := v_to_rank + v_df;
          if v_from_file not between 0 and 7 or v_from_rank not between 0 and 7
            or v_board[v_from_rank * 8 + v_from_file + 1] <> v_piece then
            v_failed := true;
          else
            v_captured := v_board[v_to_rank * 8 + v_to_file + 1];
            if v_captured = '' then
              -- Only legal as an en-passant capture onto the ep square.
              if v_ep_file = v_to_file and v_ep_rank = v_to_rank then
                v_ep_capture := true;
              else
                v_failed := true;
              end if;
            elsif (v_captured ~ '[A-Z]') = (v_side = 'w') then
              v_failed := true;
            end if;
          end if;
        else
          -- Push: one square from the target, or two from the pawn's
          -- starting rank with the intermediate square empty.
          v_from_file := v_to_file;
          v_from_rank := v_to_rank + v_df;
          if v_from_rank between 0 and 7
            and v_board[v_from_rank * 8 + v_from_file + 1] = v_piece then
            null; -- single push
          elsif v_to_rank + 2 * v_df between 0 and 7
            and v_board[(v_to_rank + 2 * v_df) * 8 + v_from_file + 1] = v_piece
            and v_board[v_from_rank * 8 + v_from_file + 1] = '' then
            v_from_rank := v_to_rank + 2 * v_df; -- double push
          else
            v_failed := true;
          end if;
          if not v_failed and v_board[v_to_rank * 8 + v_to_file + 1] <> '' then
            v_failed := true;
          end if;
        end if;
      end if;
    else
      -- Piece move: letter, optional disambiguation, optional x, target.
      v_match := regexp_match(v_san, '^([KQRBN])([a-h]?)([1-8]?)x?([a-h])([1-8])$');
      if v_match is null then
        v_failed := true;
      else
        v_to_file := ascii(v_match[4]) - 97;
        v_to_rank := v_match[5]::integer - 1;
        v_captured := v_board[v_to_rank * 8 + v_to_file + 1];
        if v_captured <> '' and (v_captured ~ '[A-Z]') = (v_side = 'w') then
          v_failed := true;
        else
          v_piece := case when v_side = 'w' then v_match[1] else lower(v_match[1]) end;
          v_candidate := '{}';
          for v_index in 1..64 loop
            continue when v_board[v_index] <> v_piece;
            v_f := (v_index - 1) % 8;
            v_r := (v_index - 1) / 8;
            continue when coalesce(v_match[2], '') <> '' and v_match[2] <> chr(97 + v_f);
            continue when coalesce(v_match[3], '') <> ''
              and v_match[3]::integer - 1 <> v_r;
            v_df := v_to_file - v_f;
            v_dr := v_to_rank - v_r;
            case v_match[1]
              when 'N' then
                v_clear := (abs(v_df) = 1 and abs(v_dr) = 2)
                  or (abs(v_df) = 2 and abs(v_dr) = 1);
              when 'K' then
                v_clear := greatest(abs(v_df), abs(v_dr)) = 1;
              when 'B' then
                v_clear := abs(v_df) = abs(v_dr) and v_df <> 0;
              when 'R' then
                v_clear := (v_df = 0) <> (v_dr = 0);
              when 'Q' then
                v_clear := (abs(v_df) = abs(v_dr) and v_df <> 0)
                  or ((v_df = 0) <> (v_dr = 0));
            end case;
            if v_clear and v_match[1] in ('B', 'R', 'Q') then
              v_step_f := sign(v_df);
              v_step_r := sign(v_dr);
              v_f := v_f + v_step_f;
              v_r := v_r + v_step_r;
              while (v_f <> v_to_file or v_r <> v_to_rank) loop
                if v_board[v_r * 8 + v_f + 1] <> '' then
                  v_clear := false;
                  exit;
                end if;
                v_f := v_f + v_step_f;
                v_r := v_r + v_step_r;
              end loop;
            end if;
            if v_clear then
              v_candidate := v_candidate || v_index;
            end if;
          end loop;
          if coalesce(array_length(v_candidate, 1), 0) = 0 then
            v_failed := true;
          elsif coalesce(array_length(v_candidate, 1), 0) > 1 then
            -- Pseudo-legal ambiguity (e.g. a pinned piece the SAN writer
            -- did not need to disambiguate): keep only moves that do not
            -- leave the mover's king attacked, as chess.js legality does.
            v_legal := '{}';
            foreach v_chosen in array v_candidate loop
              v_sim := v_board;
              v_sim[v_to_rank * 8 + v_to_file + 1] := v_piece;
              v_sim[v_chosen] := '';
              v_index := case when v_piece in ('K', 'k')
                then v_to_rank * 8 + v_to_file + 1
                else (select min(i) from generate_series(1, 64) as i
                      where v_sim[i] = case when v_side = 'w' then 'K' else 'k' end) end;
              if v_index is not null
                and not private.square_is_attacked(
                      v_sim, (v_index - 1) % 8, (v_index - 1) / 8, v_side <> 'w') then
                v_legal := v_legal || v_chosen;
              end if;
            end loop;
            if coalesce(array_length(v_legal, 1), 0) <> 1 then
              v_failed := true;
            else
              v_candidate := v_legal;
            end if;
          end if;
          if not v_failed then
            v_index := v_candidate[1];
            v_from_file := (v_index - 1) % 8;
            v_from_rank := (v_index - 1) / 8;
          end if;
        end if;
      end if;
    end if;

    exit when v_failed;

    -- Emit the key before applying the move: fenKey of the position the
    -- move is played from, plus the UCI.
    if v_side = v_student then
      if v_is_first then
        v_prefix := v_first_prefix;
      else
        v_placement := '';
        for v_r in reverse 7..0 loop
          v_row := '';
          v_empty := 0;
          for v_f in 0..7 loop
            v_piece := v_board[v_r * 8 + v_f + 1];
            if v_piece = '' then
              v_empty := v_empty + 1;
            else
              if v_empty > 0 then
                v_row := v_row || v_empty::text;
                v_empty := 0;
              end if;
              v_row := v_row || v_piece;
            end if;
          end loop;
          if v_empty > 0 then
            v_row := v_row || v_empty::text;
          end if;
          v_placement := case when v_placement = '' then v_row
            else v_placement || '/' || v_row end;
        end loop;
        -- En-passant field, chess.js style: printed only when a pawn of
        -- the side to move stands beside the pawn that just pushed two
        -- squares and capturing en passant is legal (king stays safe).
        v_ep_field := '-';
        if v_ep_file is not null then
          v_pushed_rank := v_ep_rank + case when v_side = 'w' then -1 else 1 end;
          foreach v_f in array array[v_ep_file - 1, v_ep_file + 1] loop
            continue when v_f not between 0 and 7;
            continue when v_board[v_pushed_rank * 8 + v_f + 1]
              <> (case when v_side = 'w' then 'P' else 'p' end);
            v_sim := v_board;
            v_sim[v_ep_rank * 8 + v_ep_file + 1] :=
              case when v_side = 'w' then 'P' else 'p' end;
            v_sim[v_pushed_rank * 8 + v_f + 1] := '';
            v_sim[v_pushed_rank * 8 + v_ep_file + 1] := '';
            v_index := (select min(i) from generate_series(1, 64) as i
                        where v_sim[i] = case when v_side = 'w' then 'K' else 'k' end);
            if v_index is not null
              and not private.square_is_attacked(
                    v_sim, (v_index - 1) % 8, (v_index - 1) / 8, v_side <> 'w') then
              v_ep_field := chr(97 + v_ep_file) || (v_ep_rank + 1)::text;
              exit;
            end if;
          end loop;
        end if;
        v_prefix := v_placement || ' ' || v_side || ' '
          || case when v_castle = '' then '-' else v_castle end
          || ' ' || v_ep_field;
      end if;
      if not v_is_null then
        v_uci := chr(97 + v_from_file) || (v_from_rank + 1)::text
          || chr(97 + v_to_file) || (v_to_rank + 1)::text
          || coalesce(lower(v_promo), '');
      end if;
      v_keys := v_keys || (v_prefix || ':' || v_uci);
    end if;

    -- Apply the move (a null move only flips the side and clears ep).
    if v_is_null then
      v_ep_file := null;
      v_ep_rank := null;
    else
      v_piece := v_board[v_from_rank * 8 + v_from_file + 1];
      v_captured := v_board[v_to_rank * 8 + v_to_file + 1];
      v_board[v_from_rank * 8 + v_from_file + 1] := '';
      v_board[v_to_rank * 8 + v_to_file + 1] := case
        when v_promo is not null then case when v_side = 'w' then v_promo else lower(v_promo) end
        else v_piece end;
      if v_ep_capture then
        v_board[v_from_rank * 8 + v_to_file + 1] := '';
      end if;
      if v_is_castle then
        v_board[v_rook_to] := v_board[v_rook_from];
        v_board[v_rook_from] := '';
      end if;
      if v_piece = 'K' then
        v_castle := replace(replace(v_castle, 'K', ''), 'Q', '');
      elsif v_piece = 'k' then
        v_castle := replace(replace(v_castle, 'k', ''), 'q', '');
      end if;
      if v_from_file = 0 and v_from_rank = 0 then v_castle := replace(v_castle, 'Q', ''); end if;
      if v_from_file = 7 and v_from_rank = 0 then v_castle := replace(v_castle, 'K', ''); end if;
      if v_from_file = 0 and v_from_rank = 7 then v_castle := replace(v_castle, 'q', ''); end if;
      if v_from_file = 7 and v_from_rank = 7 then v_castle := replace(v_castle, 'k', ''); end if;
      if v_to_file = 0 and v_to_rank = 0 and v_captured = 'R' then v_castle := replace(v_castle, 'Q', ''); end if;
      if v_to_file = 7 and v_to_rank = 0 and v_captured = 'R' then v_castle := replace(v_castle, 'K', ''); end if;
      if v_to_file = 0 and v_to_rank = 7 and v_captured = 'r' then v_castle := replace(v_castle, 'q', ''); end if;
      if v_to_file = 7 and v_to_rank = 7 and v_captured = 'r' then v_castle := replace(v_castle, 'k', ''); end if;

      if v_piece in ('P', 'p') and abs(v_to_rank - v_from_rank) = 2 then
        v_ep_file := v_from_file;
        v_ep_rank := (v_from_rank + v_to_rank) / 2;
      else
        v_ep_file := null;
        v_ep_rank := null;
      end if;
    end if;

    v_side := case when v_side = 'w' then 'b' else 'w' end;
    v_is_first := false;
  end loop;

  return v_keys;
end;
$$;

revoke all on function private.square_is_attacked(text[], integer, integer, boolean),
  private.course_line_move_keys(text, text)
  from public, anon, authenticated;

-- ------------------------------------------------------------ leaderboard

create or replace function public.course_leaderboard(p_course_id uuid, p_chapter_id text, p_period text)
returns table (place bigint, nickname text, points bigint, mine boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_since timestamptz;
begin
  if p_period not in ('week', 'month', 'all') then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  if (select auth.uid()) is null or not public.can_access_course(p_course_id) then
    return;
  end if;
  v_since := case p_period
    when 'week' then now() - interval '7 days'
    when 'month' then now() - interval '30 days'
  end;
  return query
  with entrants as (
    select p.user_id, p.data, pp.display_name as nickname
    from public.course_move_progress p
    join public.course_leaderboard_members lm on lm.user_id = p.user_id
    join public.public_profiles pp on pp.user_id = lm.user_id
    where p.course_key = p_course_id::text
  ),
  course_lines as (
    select line ->> 'id' as id, coalesce(line ->> 'pgn', '') as pgn, c.color as color
    from public.courses c
    cross join lateral jsonb_array_elements(coalesce(c.chapters, '[]'::jsonb)) as chapter
    cross join lateral jsonb_array_elements(coalesce(chapter -> 'variations', '[]'::jsonb)) as line
    where c.id = p_course_id
      and (p_chapter_id is null or chapter ->> 'id' = p_chapter_id)
  ),
  -- SIG-1732: only keys that really occur as student moves of these lines
  -- (replayed from the course PGN) can score; invented keys match nothing.
  valid_keys as (
    select cl.id as line_id, k.key
    from course_lines cl
    cross join lateral unnest(private.course_line_move_keys(cl.pgn, cl.color)) as k(key)
  ),
  move_keys as (
    select distinct e.user_id, vk.key
    from entrants e
    cross join course_lines l
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(e.data -> 'lines' -> l.id) = 'array'
        then e.data -> 'lines' -> l.id else '[]'::jsonb end
    ) as mk
    join valid_keys vk on vk.line_id = l.id and vk.key = mk
  ),
  scored as (
    select e.user_id, e.nickname,
      coalesce(sum(
        case
          when coalesce(jsonb_typeof(e.data -> 'moves' -> k.key), '') <> 'object' then 0
          when p_period = 'all'
            then 1 + private.json_int(e.data -> 'moves' -> k.key -> 'reviewLevel', 10)
          when private.safe_timestamptz(e.data -> 'moves' -> k.key ->> 'lastReviewedAt') >= v_since then 1
          else 0
        end
      ), 0)::bigint as pts
    from entrants e
    left join move_keys k on k.user_id = e.user_id
    group by e.user_id, e.nickname
  ),
  ranked as (
    select (rank() over (order by s.pts desc))::bigint as pl, s.nickname as nick, s.pts,
      s.user_id = (select auth.uid()) as me
    from scored s
    where s.pts > 0
  )
  select r.pl, r.nick, r.pts, r.me
  from ranked r
  where r.pl <= 20 or r.me
  order by r.pl, r.nick;
end;
$$;

revoke all on function public.course_leaderboard(uuid, text, text) from public, anon, authenticated;
grant execute on function public.course_leaderboard(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
