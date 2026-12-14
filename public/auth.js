import { $, api, el, toast } from './lib.js';
import { language, t } from './i18n.js';

const dialog = $('#dialog');

function labelled(text, input, hint) {
  return el('label', {}, text, input, hint && el('span', { class: 'hint' }, hint));
}
const passwordInput = (name, autocomplete) =>
  el('input', { id: `auth-${name}`, class: 'field', type: 'password', name, autocomplete, required: true, maxlength: '512', autocapitalize: 'off', spellcheck: 'false' });
const nameInput = () =>
  el('input', { id: 'auth-username', class: 'field', name: 'username', autocomplete: 'username', required: true, maxlength: '32', autocapitalize: 'off', spellcheck: 'false' });

// Formular, das beim Absenden gesperrt wird, damit nichts doppelt abgeschickt wird.
function form(children, onSubmit, submitLabel) {
  const error = el('div', { class: 'error', role: 'alert' });
  const submit = el('button', { class: 'btn primary', type: 'submit' }, submitLabel);
  const node = el('form', { method: 'post', novalidate: true }, ...children, error);
  node.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    try {
      await onSubmit();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });
  return { node, submit, error };
}

const checkRepeat = (a, b) => {
  if (a.value !== b.value) throw new Error(t('auth.mismatch'));
};

/* ---------- Anmeldung, Einrichtung, erzwungene Passwortänderung ---------- */

export function authScreen(session) {
  const root = $('#auth');
  $('.wrap').hidden = true;
  root.hidden = false;

  return new Promise((resolve) => {
    const done = (next) => {
      root.replaceChildren();
      root.hidden = true;
      $('.wrap').hidden = false;
      resolve(next);
    };
    const card = (title, intro, f) => {
      f.node.append(el('div', { class: 'actions' }, f.submit));
      root.replaceChildren(el('div', { class: 'auth-card' }, el('h1', {}, title), intro && el('p', { class: 'hint' }, intro), f.node));
      (f.node.querySelector('input') ?? f.submit).focus();
    };

    if (session.setupRequired) {
      const name = nameInput();
      const pw = passwordInput('password', 'new-password');
      const again = passwordInput('again', 'new-password');
      const code = el('input', { id: 'auth-code', class: 'field', name: 'code', required: true, maxlength: '64', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
      card(
        t('auth.setupTitle'),
        t('auth.setupIntro'),
        form(
          [
            ...(session.setupCodeRequired ? [labelled(t('auth.setupCode'), code, t('auth.setupCodeHint'))] : []),
            labelled(t('auth.username'), name),
            labelled(t('auth.password'), pw, t('auth.minChars')),
            labelled(t('auth.passwordRepeat'), again),
          ],
          async () => {
            checkRepeat(pw, again);
            done(await api('POST', '/api/auth/setup', { username: name.value, password: pw.value, code: code.value }));
          },
          t('auth.setup'),
        ),
      );
    } else if (session.user?.mustChange) {
      const current = passwordInput('current', 'current-password');
      const next = passwordInput('next', 'new-password');
      const again = passwordInput('again', 'new-password');
      const f = form(
        [labelled(t('auth.oneTime'), current), labelled(t('auth.newPassword'), next, t('auth.minChars')), labelled(t('auth.newPasswordRepeat'), again)],
        async () => {
          checkRepeat(next, again);
          done(await api('POST', '/api/auth/password', { current: current.value, next: next.value }));
        },
        t('auth.setPassword'),
      );
      card(t('auth.welcome', { name: session.user.username }), t('auth.setOwn'), f);
      const out = el('button', { class: 'btn', type: 'button' }, t('common.cancel'));
      out.addEventListener('click', async () => {
        await api('POST', '/api/auth/logout').catch(() => {});
        location.reload();
      });
      f.node.querySelector('.actions').prepend(out);
    } else {
      const name = nameInput();
      const pw = passwordInput('password', 'current-password');
      card(
        t('auth.signIn'),
        null,
        form([labelled(t('auth.username'), name), labelled(t('auth.password'), pw)], async () => done(await api('POST', '/api/auth/login', { username: name.value, password: pw.value })), t('auth.signIn')),
      );
    }
  });
}

/* ---------- Konto (im Einstellungsdialog) ---------- */

export function accountSection(state, onBack) {
  const user = state.user;
  const change = el('button', { class: 'btn small', type: 'button' }, t('auth.changeMenu'));
  change.addEventListener('click', () => openPasswordDialog(onBack));
  const logout = el('button', { class: 'btn small', type: 'button' }, t('auth.signOut'));
  logout.addEventListener('click', async () => {
    await api('POST', '/api/auth/logout').catch(() => {});
    location.reload();
  });
  const users = el('button', { class: 'btn small', type: 'button' }, t('auth.manageUsers'));
  users.addEventListener('click', () => openUsersDialog(user.username, onBack));

  return el(
    'div',
    { class: 'account' },
    el(
      'div',
      { class: 'account-head' },
      el('div', { class: 'account-user' }, el('strong', {}, user.username), el('span', { class: 'hint' }, ` · ${user.role === 'admin' ? 'Administrator' : 'Benutzer'}`)),
      logout,
    ),
    el('div', { class: 'grid-2' }, change, user.role === 'admin' && users),
  );
}

function openPasswordDialog(onBack) {
  const current = passwordInput('current', 'current-password');
  const next = passwordInput('next', 'new-password');
  const again = passwordInput('again', 'new-password');
  const cancel = el('button', { class: 'btn', type: 'button' }, onBack ? t('common.back') : t('common.cancel'));
  cancel.addEventListener('click', () => (onBack ? onBack() : dialog.close()));
  const f = form(
    [labelled(t('auth.currentPassword'), current), labelled(t('auth.newPassword'), next, t('auth.minChars')), labelled(t('auth.newPasswordRepeat'), again)],
    async () => {
      checkRepeat(next, again);
      await api('POST', '/api/auth/password', { current: current.value, next: next.value });
      dialog.close();
      toast(t('auth.changed'));
    },
    t('common.save'),
  );
  f.node.append(el('div', { class: 'actions' }, cancel, f.submit));
  dialog.replaceChildren(el('div', { class: 'dialog-body' }, el('h2', {}, t('auth.changeTitle')), f.node));
  if (!dialog.open) dialog.showModal();
  current.focus();
}

/* ---------- Benutzerverwaltung ---------- */

const when = (ms) => (ms ? new Date(ms).toLocaleString(language(), { dateStyle: 'short', timeStyle: 'short' }) : t('auth.never'));

function secretBox(username, secret) {
  const input = el('input', { id: `secret-${username}`, name: 'temporaryPassword', class: 'field mono', readonly: true, value: secret, 'aria-label': t('auth.oneTime') });
  input.addEventListener('focus', () => input.select());
  const copy = el('button', { class: 'btn small', type: 'button' }, t('common.copy'));
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(secret);
      toast(t('common.copied'));
    } catch {
      input.select();
      toast(t('common.copyManual'));
    }
  });
  return el(
    'div',
    { class: 'secret', role: 'status' },
    el('strong', {}, t('auth.oneTimeFor', { name: username })),
    el('div', { class: 'row' }, input, copy),
    el('span', { class: 'hint' }, t('auth.oneTimeHint')),
  );
}

export async function openUsersDialog(self, onBack) {
  const holder = el('div', { class: 'dialog-body' });
  dialog.replaceChildren(holder);
  if (!dialog.open) dialog.showModal();

  let secret = null;
  let users = (await api('GET', '/api/users')).users;
  const error = el('div', { class: 'error', role: 'alert' });

  const act = async (fn) => {
    error.textContent = '';
    try {
      const res = await fn();
      users = res.users;
      secret = res.temporaryPassword ? secretBox(res.username, res.temporaryPassword) : null;
      draw();
    } catch (err) {
      error.textContent = err.message;
    }
  };

  function draw() {
    const name = el('input', { id: 'user-new-username', name: 'newUsername', class: 'field', placeholder: t('auth.username'), maxlength: '32', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': t('auth.username') });
    const role = el('select', { id: 'user-new-role', name: 'role', class: 'field', 'aria-label': t('field.role') }, el('option', { value: 'user' }, t('auth.roleUser')), el('option', { value: 'admin' }, t('auth.roleAdmin')));
    const create = el('button', { class: 'btn primary', type: 'button' }, t('common.create'));
    create.addEventListener('click', () => act(() => api('POST', '/api/users', { username: name.value, role: role.value })));
    const close = el('button', { class: 'btn', type: 'button' }, onBack ? t('common.back') : t('common.close'));
    close.addEventListener('click', () => (onBack ? onBack() : dialog.close()));

    const rows = users.map((u) => {
      const reset = el('button', { class: 'btn small', type: 'button' }, t('auth.reset'));
      reset.addEventListener('click', () => {
        if (confirm(t('auth.confirmReset', { name: u.username }))) {
          act(() => api('POST', `/api/users/${u.id}/reset`));
        }
      });
      const del = el('button', { class: 'btn small danger', type: 'button' }, t('common.delete'));
      del.addEventListener('click', () => {
        if (confirm(t('auth.confirmDelete', { name: u.username }))) {
          act(() => api('DELETE', `/api/users/${u.id}`));
        }
      });
      const me = u.username.toLowerCase() === self.toLowerCase();
      return el(
        'li',
        { class: 'user-row' },
        el(
          'div',
          { class: 'user-info' },
          el('strong', {}, u.username),
          el('span', { class: 'hint' }, `${u.role === 'admin' ? t('auth.roleAdmin') : t('auth.roleUser')} · ${u.mustChange ? t('auth.notSet') : t('auth.lastActive', { when: when(u.lastSeen) })}`),
        ),
        !me && el('div', { class: 'row' }, reset, del),
      );
    });

    holder.replaceChildren(
      el('h2', {}, t('auth.users')),
      el('ul', { class: 'users' }, rows),
      error,
      secret,
      el('hr', { class: 'divider' }),
      el('strong', {}, t('auth.newUser')),
      el('div', { class: 'row' }, name, role),
      el('div', { class: 'actions' }, close, create),
    );
  }
  draw();
}
