// Benutzer von der Kommandozeile verwalten (z. B. zum Einrichten per Skript oder bei Aussperrung).
//   node scripts/user.js list
//   NEW_PASSWORD=… node scripts/user.js create <name> <admin|user>    (Passwort muss beim ersten Login geändert werden)
//   NEW_PASSWORD=… node scripts/user.js reset <name>
//   node scripts/user.js adopt <name>      (herrenlose Daten aus der Zeit vor der Benutzerverwaltung übernehmen)
// Ohne NEW_PASSWORD wird ein Einmal-Passwort erzeugt und ausgegeben. Daten aus der Zeit vor der Benutzerverwaltung
// gehören dem ersten angelegten Benutzer.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from '../server/db.js';
import { checkPassword, hashPassword, temporaryPassword } from '../server/auth.js';
import { HttpError, role as checkRole, username as checkUsername } from '../server/validate.js';
import { pickLanguage, tr } from '../server/i18n.js';

// Sprache der Ausgabe: aus LC_ALL/LANG (z. B. de_DE.UTF-8), sonst Englisch.
const lang = pickLanguage('auto', (process.env.LC_ALL || process.env.LANG || '').split('.')[0].replace('_', '-'));
const t = (key, params) => tr(lang, key, params);

const [cmd, name, roleArg] = process.argv.slice(2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.resolve(process.env.DATA_DIR ?? path.join(root, 'data'));
const usage = () => {
  console.error(t('cli.usage'));
  process.exit(1);
};

const store = openStore(dataDir);

function adopt(userId) {
  store.adoptLegacy(userId);
  console.log(t('cli.adopted'));
}
const password = process.env.NEW_PASSWORD || temporaryPassword();
// Ein selbst gewähltes Passwort muss dieselben Regeln erfüllen wie in der Oberfläche (es bleibt trotzdem ein Einmal-Passwort).
const checkedPassword = (username) => (process.env.NEW_PASSWORD ? checkPassword(password, username) : password);
const tempExpires = Date.now() + 7 * 24 * 60 * 60 * 1000;

try {
  if (cmd === 'list') {
    for (const u of store.listUsers()) console.log(`${u.username}\t${u.role}${u.mustChange ? `\t(${t('cli.mustChange')})` : ''}`);
  } else if (cmd === 'create' && name) {
    const username = checkUsername(name);
    const role = checkRole(roleArg ?? 'user', '@field.role');
    const hash = await hashPassword(checkedPassword(username));
    const id = store.createUser({ username, role, hash, mustChange: true, tempExpires });
    if (store.hasOrphans()) adopt(id);
    console.log(t('cli.created', { name, password }));
  } else if (cmd === 'adopt' && name) {
    const user = store.findUser(name);
    if (!user) throw new HttpError(404, 'err.userNotFound');
    adopt(user.id);
  } else if (cmd === 'reset' && name) {
    const user = store.findUser(name);
    if (!user) throw new HttpError(404, 'err.userNotFound');
    store.setPassword(user.id, await hashPassword(checkedPassword(user.username)), { mustChange: true, tempExpires });
    store.deleteSessionsOf(user.id);
    console.log(t('cli.reset', { name: user.username, password }));
  } else usage();
} catch (err) {
  console.error(t('cli.error', { message: tr(lang, err.message, err.params) }));
  process.exitCode = 1;
} finally {
  store.close();
}
