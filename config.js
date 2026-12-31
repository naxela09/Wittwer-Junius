// Zugangsdaten des Supabase-Projekts "Wittwer-Junius".
// Nur den Text zwischen den Anführungszeichen ersetzen, die Anführungszeichen stehen lassen.
//
// SUPABASE_URL:      die Projekt-Adresse, beginnt mit https:// und endet mit .supabase.co
// SUPABASE_ANON_KEY: der öffentliche Schlüssel ("anon public" oder "publishable")
//                    NIEMALS den Schlüssel "service_role" oder "secret" eintragen!

window.SUPABASE_URL ="https://wfvhiactqeqdexbnyual.supabase.co";
window.SUPABASE_ANON_KEY ="sb_publishable_aiHbtzn01U1IT9lUeWXA-Q_SFiTvkVt";

// Gemeinsames Konto zum Bearbeiten (Supabase > Authentication > Users).
// Sein Passwort ist der Code, den man in der App eingibt. Den Code NIEMALS hier eintragen!
// ".invalid" gibt es absichtlich nicht: So kann niemand das Passwort per E-Mail zurücksetzen.
window.BEARBEITER_EMAIL = "bearbeiten@wittwer-junius.invalid";
// Öffentliches Anfangs-Passwort dieses Kontos. Solange es gilt, ist noch kein Code festgelegt:
// Wer zuerst auf "Bearbeiten" klickt, legt den Code fest. Danach ist es wertlos.
window.START_CODE = "wittwer-junius-start";
