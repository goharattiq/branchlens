import { createContext, useContext } from 'react';

/**
 * Facts about the open comparison that deep components need but the components between them do not:
 * the folder holding the compare branch's files (for "Open in editor"), and the page's Refresh.
 */
export interface ReviewEnv {
  /** Absolute path of the checkout to open files from, or null while unknown. */
  checkout: string | null;
  /** Re-reads branches and the comparison (a card whose worktree moved on offers it). */
  refresh?(): void;
}

export const ReviewEnvContext = createContext<ReviewEnv>({ checkout: null });
export const useReviewEnv = () => useContext(ReviewEnvContext);
