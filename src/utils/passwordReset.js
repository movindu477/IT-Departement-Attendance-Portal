/**
 * What to tell the person after a reset request. Returns null for "show the
 * confirmation". An unknown address gets the same confirmation as a real one,
 * so this form cannot be used to find out who has an account. (Firebase's
 * email enumeration protection, when on, already hides it; this covers
 * projects where it is off.)
 */
export function resetErrorMessage(code) {
  switch (code) {
    case 'auth/user-not-found':
      return null;
    case 'auth/invalid-email':
    case 'auth/missing-email':
      return 'Enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many reset requests from this device. Please wait a few minutes, then try again.';
    case 'auth/network-request-failed':
      return 'Couldn’t reach the server. Check your connection and try again.';
    default:
      return 'Couldn’t send the reset email just now. Please try again in a moment.';
  }
}
