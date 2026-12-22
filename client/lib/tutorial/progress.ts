// What the browser remembers about the tutorial. Storage may be blocked (private
// windows, strict settings): then it simply isn't remembered.

/** Set once the tutorial is finished or its menu prompt dismissed. */
const SEEN_KEY = 'zentra.tutorial';
/** Set by the tutorial's last screen for the menu to act on, once. */
const FIND_MATCH_KEY = 'zentra.findMatch';

export function tutorialSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) !== null;
  } catch {
    return false;
  }
}

export function markTutorialSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Not remembered.
  }
}

export function requestFindMatch(): void {
  try {
    sessionStorage.setItem(FIND_MATCH_KEY, '1');
  } catch {
    // They press Find Match themselves.
  }
}

export function takeFindMatch(): boolean {
  try {
    const asked = sessionStorage.getItem(FIND_MATCH_KEY) !== null;
    sessionStorage.removeItem(FIND_MATCH_KEY);
    return asked;
  } catch {
    return false;
  }
}
