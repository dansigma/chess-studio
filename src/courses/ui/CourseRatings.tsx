"use client";

import { useEffect, useState, type FormEvent } from "react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { loadCourseRatings, type CourseRating, type CourseReview } from "../ratings";
import { RatingSummary } from "./CourseFacts";

const EMPTY_RATING = { average: null, count: 0 };
const FIELD = "rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg";

export function CourseRatings({ id, userId, ready, hasProgress, initialRating, initialReviews, locale }: {
  id: string;
  userId: string | null;
  ready: boolean;
  hasProgress: boolean;
  initialRating?: CourseRating;
  initialReviews?: CourseReview[];
  locale: SiteLocale;
}) {
  const [rating, setRating] = useState(initialRating ?? EMPTY_RATING);
  const [reviews, setReviews] = useState(initialReviews ?? []);

  async function refresh() {
    const client = createBrowserSupabase();
    if (!client) return;
    const [ratings, result] = await Promise.all([
      loadCourseRatings(client, [id]),
      client.rpc("course_reviews", { p_course_id: id }),
    ]);
    const current = ratings.get(id);
    if (current) setRating(current);
    if (result.data) setReviews(result.data);
  }

  return (
    <section className="mt-8 space-y-3" aria-labelledby="course-ratings-heading">
      <h2 id="course-ratings-heading" className="text-body font-semibold text-studio-fg">
        {tCourse(locale, "course.rating.heading")}
      </h2>
      <RatingSummary rating={rating} locale={locale} />
      {reviews.length ? (
        <ul className="divide-y divide-studio-border rounded-xl border border-studio-border px-4">
          {reviews.map(({ stars, review }, index) => (
            <li key={index} className="space-y-1 py-3">
              <RatingSummary rating={{ average: stars, count: 1 }} locale={locale} />
              <p className="whitespace-pre-wrap break-words text-body text-studio-fg">{review}</p>
            </li>
          ))}
        </ul>
      ) : null}
      {ready && userId ? <RatingForm key={userId} id={id} hasProgress={hasProgress} locale={locale} onSave={refresh} /> : null}
    </section>
  );
}

function RatingForm({ id, hasProgress, locale, onSave }: {
  id: string;
  hasProgress: boolean;
  locale: SiteLocale;
  onSave: () => Promise<void>;
}) {
  const [eligible, setEligible] = useState(false);
  const [stars, setStars] = useState(0);
  const [review, setReview] = useState("");
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  useEffect(() => {
    const client = createBrowserSupabase();
    if (!client) return;
    let active = true;
    void (async () => {
      const { data: canRate } = await client.rpc("can_rate_course", { p_course_id: id });
      if (!active || !canRate) return;
      const { data, error } = await client.from("course_ratings").select("stars, review").eq("course_id", id).maybeSingle();
      if (!active || error) return;
      setStars(data?.stars ?? 0);
      setReview(data?.review ?? "");
      setEligible(true);
    })();
    return () => { active = false; };
  }, [id, hasProgress]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = createBrowserSupabase();
    if (!client || status === "saving") return;
    setStatus("saving");
    try {
      const { error } = await client.rpc("save_course_rating", { p_course_id: id, p_stars: stars, p_review: review });
      setStatus(error ? "error" : "saved");
      if (!error) void onSave();
    } catch {
      setStatus("error");
    }
  }

  if (!eligible) return null;
  return (
    <form onSubmit={submit} className="max-w-lg space-y-3 rounded-xl border border-studio-border p-4">
      <label className="flex items-center gap-3 text-body text-studio-fg">
        {tCourse(locale, "course.rating.stars")}
        <select required disabled={status === "saving"} value={stars || ""} onChange={(event) => {
          setStars(Number(event.target.value));
          setStatus("idle");
        }} className={FIELD}>
          <option value="" disabled>—</option>
          {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>
      <label className="block space-y-1 text-body text-studio-fg">
        {tCourse(locale, "course.rating.review")}
        <textarea maxLength={1000} rows={3} disabled={status === "saving"} value={review} onChange={(event) => {
          setReview(event.target.value);
          setStatus("idle");
        }} className={`${FIELD} block w-full`} />
      </label>
      <button type="submit" disabled={!stars || status === "saving"} className="rounded-lg bg-studio-accent px-3 py-2 text-body font-medium text-studio-accent-fg disabled:opacity-50">
        {tCourse(locale, "course.rating.save")}
      </button>
      {status === "saved" || status === "error" ? <p role="status" className="text-caption text-studio-muted">
        {tCourse(locale, status === "saved" ? "course.rating.saved" : "course.rating.error")}
      </p> : null}
    </form>
  );
}
