// Snapshot just before 16.Nxe6. Stockfish 19 lite depth 16 (+793 cp),
// Pinokio base at 1600/1600 with eight plies of history (71.4%).
export const SICILIAN = {
  image: "/landing/sicilian.webp",
  evaluation: "+7.93",
  rating: 1600,
  probability: 71,
  moveNumber: 16,
  san: "Nxe6",
  line: "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 g6 6. Bc4 Bg7 7. O-O O-O 8. Re1 Nc6 9. h3 Bg4 10. hxg4 Nxg4 11. Be2 Nf6 12. Be3 Ne8 13. Qd2 f5 14. exf5 gxf5 15. Bc4 e6",
} as const;
export const MATE_IN_ONE = "6k1/5ppp/p7/1p6/1P6/P5P1/5P1P/4R1K1 w - - 0 1";
