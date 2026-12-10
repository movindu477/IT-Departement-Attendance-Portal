import { createClient } from '@supabase/supabase-js';
import { auth } from './firebase';

// Supabase backs only archive downloads and avatar uploads. createClient()
// throws synchronously when the URL is missing, and because this module is
// imported at app start, that used to blank the whole site whenever the
// VITE_SUPABASE_* variables were absent. Without them the client is null and
// the two features report it via requireSupabase(); attendance keeps working.
const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabaseConfigError = !url || !anonKey
  ? new Error('Supabase is not configured: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env (see .env.example), then restart the dev server.')
  : null;

export const supabase = supabaseConfigError
  ? null
  : createClient(url, anonKey, {
      accessToken: async () => {
        // `auth` is null when the Firebase config is missing — see firebase.js
        const user = auth?.currentUser;
        if (!user) return null;
        return await user.getIdToken();
      },
    });

if (supabaseConfigError) console.warn(supabaseConfigError.message);

/** The client, or a clear error for the feature that needed it. */
export function requireSupabase() {
  if (!supabase) throw supabaseConfigError;
  return supabase;
}
