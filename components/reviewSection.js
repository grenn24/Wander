'use client';
import {
  createContext, useCallback, useContext, useEffect, useRef,
} from 'react';

/*
 * One review of everything an answer proposed (components/AskReview.jsx).
 *
 * Each kind's card sits inside it as a section: it leaves out its own card
 * and buttons, and hands its Apply to the review's one button. On its own
 * (the command bar), a card has no review and keeps both.
 */
export const ReviewContext = createContext(null);

/**
 * The review a card is in, or null, and how it hands over its Apply: call
 * the second with the card's apply function on every render. That function
 * resolves true once its changes are saved and false when they were not (it
 * failed and says why, or the traveller went back from choosing a place), so
 * the review stops there and leaves the rest to apply.
 *
 * Called before a card's early returns, so the order of hooks never changes.
 */
export function useReviewSection(kind) {
  const review = useContext(ReviewContext);
  const latest = useRef(null);
  useEffect(() => {
    if (!review) return undefined;
    return review.register(kind, () => (latest.current ? latest.current() : Promise.resolve(false)));
  }, [review, kind]);
  const applyWith = useCallback((fn) => { latest.current = fn; }, []);
  return [review, applyWith];
}
