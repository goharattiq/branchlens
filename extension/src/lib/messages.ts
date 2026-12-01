/**
 * Messages between the github.com content script and the service worker.
 */
import type { GhCompare } from './github';

/** "Open this GitHub comparison against the local checkout", sent when the in-page pill is clicked. */
export interface OpenCompareMessage {
  type: 'branchlens:open-compare';
  detected: GhCompare;
}
