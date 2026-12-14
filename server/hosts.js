import net from 'node:net';

// Schutz gegen DNS-Rebinding: Der Host-Header muss bekannt sein.
// Ohne Konfiguration sind Loopback und IP-Adressen erlaubt (Rebinding braucht einen Hostnamen).
// Hinter einem Tunnel/Proxy die öffentliche Domain in den Einstellungen (allowedHosts) eintragen (kommagetrennt, `*.example.com` für Subdomains und die Hauptdomain).
export function hostAllowed(header, allowed = []) {
  if (!header) return false;
  const host = header.startsWith('[') ? header.slice(1, header.indexOf(']')) : header.replace(/:\d+$/, '');
  const h = host.toLowerCase();
  if (h === 'localhost' || net.isIP(h)) return true;
  return allowed.some((a) => (a.startsWith('*.') ? (h === a.slice(2) || h.endsWith(a.slice(1))) : a === h));
}

export const parseAllowedHosts = (value = '') =>
  value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
