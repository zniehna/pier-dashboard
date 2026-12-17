// Import von Lesezeichen-Dateien (Dialoge). Wird erst beim Importieren nachgeladen, damit der Seitenaufruf davon unberührt bleibt.
import { el } from './lib.js';
import { t } from './i18n.js';
import { parseHtml, toDump } from './netscape.js?v=0.2.3';

const normUrl = (u) => u.trim().toLowerCase().replace(/#.*$/, '').replace(/\/+$/, '');
const host = (u) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

// ctx: { dialog, getState, getOverview, mutate, toast, loadIconNames, suggestIconFrom }
export async function runImport(text, ctx) {
  const { dialog, mutate, toast } = ctx;

  // Alte Sicherungen (JSON) bleiben importierbar.
  if (text.trimStart().startsWith('{')) {
    if (!confirm(t('imp.confirmReplace'))) return;
    await mutate('POST', '/api/import', JSON.parse(text));
    dialog.close();
    toast(t('imp.done'));
    return;
  }

  const parsed = parseHtml(text, { noFolder: t('imp.noFolder') });
  const hasLinks = parsed.folders.some((f) => f.links.length) || parsed.podcasts.length || parsed.feeds.length;
  const hasStructure = parsed.dashboard && (parsed.settings || parsed.pages.length || parsed.folders.length);
  if (!hasLinks && !hasStructure) throw new Error(t('imp.noBookmarks'));

  if (parsed.dashboard) {
    const mode = await chooseMode(parsed, ctx);
    if (!mode) return;
    if (mode === 'restore') {
      if (parsed.incomplete || parsed.skipped || parsed.folders.some((f) => f.loose)) {
        dialog.close();
        throw new Error(t('imp.incomplete'));
      }
      if (!confirm(t('imp.confirmRestore'))) return;
      await mutate('POST', '/api/import', toDump(parsed));
      dialog.close();
      toast(t('imp.restored'));
      return;
    }
  }
  showMapping(parsed, ctx, await ctx.getOverview());
}

function chooseMode(parsed, { dialog }) {
  const links = parsed.folders.reduce((n, f) => n + f.links.length, 0);
  const feeds = parsed.podcasts.length + parsed.feeds.length;
  return new Promise((resolve) => {
    const button = (label, value, cls = 'btn') => {
      const b = el('button', { class: cls, type: 'button' }, label);
      b.addEventListener('click', () => resolve(value));
      return b;
    };
    dialog.addEventListener('close', () => resolve(null), { once: true });
    dialog.replaceChildren(
      el(
        'div',
        { class: 'dialog-body' },
        el('h2', {}, t('imp.backupTitle')),
        el('p', { class: 'hint' }, t(feeds ? 'imp.backupBodyFeeds' : 'imp.backupBody', { links, feeds })),
        feeds ? el('p', { class: 'hint' }, t('imp.feedsNote')) : null,
        button(t('imp.restoreBtn'), 'restore', 'btn primary'),
        links > 0 && button(t('imp.addBtn'), 'add'),
        el('div', { class: 'actions' }, button(t('common.cancel'), null)),
      ),
    );
  }).then((mode) => {
    if (mode === null) dialog.close();
    return mode;
  });
}

// overview: alle Seiten, Kategorien und Adressen des Benutzers (nicht nur die offene Seite), damit Duplikate überall erkannt werden.
function showMapping(parsed, ctx, overview) {
  const { dialog, getState, mutate, toast, loadIconNames, suggestIconFrom } = ctx;
  const currentPage = getState().page;
  const pageName = new Map(overview.pages.map((p) => [p.id, p.name]));
  const manyPages = overview.pages.length > 1;
  const categoryLabel = (c) => (manyPages ? `${pageName.get(c.page_id)} / ${c.name}` : c.name);

  const known = new Set([...overview.apps, ...overview.categories.flatMap((c) => c.bookmarks)].map((i) => normUrl(i.url)));
  const seen = new Set();
  const folders = parsed.folders
    .filter((f) => f.links.length)
    .map((folder) => {
      const sameName = overview.categories.filter((c) => c.name.toLowerCase() === folder.name.toLowerCase());
      const existing = sameName.find((c) => c.page_id === currentPage) ?? sameName[0];
      return {
        folder,
        target: folder.apps ? 'apps' : existing ? `c:${existing.id}` : 'new',
        links: folder.links.map((link) => {
          const key = normUrl(link.url);
          const dup = known.has(key) || seen.has(key);
          seen.add(key);
          return { link, dup, include: true };
        }),
      };
    });

  const pageSelect = manyPages && el('select', { class: 'field', 'aria-label': t('imp.pageForNew') }, overview.pages.map((p) => el('option', { value: p.id, selected: p.id === currentPage }, p.name)));
  const skipDups = el('input', { type: 'checkbox', checked: true });
  const useIcons = el('input', { type: 'checkbox', checked: true });
  const summary = el('p', { class: 'hint' });
  const error = el('div', { class: 'error', role: 'alert' });
  const submit = el('button', { class: 'btn primary', type: 'submit' }, t('common.import'));

  const applyDupRule = () => folders.forEach((f) => f.links.forEach((l) => (l.include = !(skipDups.checked && l.dup))));

  const counts = () => {
    let take = 0;
    let dups = 0;
    for (const f of folders) {
      for (const l of f.links) {
        if (l.dup) dups += 1;
        if (f.target !== 'skip' && l.include) take += 1;
      }
    }
    return { take, dups };
  };

  const refresh = () => {
    const { take, dups } = counts();
    summary.textContent =
      t(take === 1 ? 'imp.willOne' : 'imp.willMany', { n: take }) +
      (dups ? `, ${t('imp.dups', { n: dups })}` : '') +
      (parsed.skipped ? `, ${t('imp.skipped', { n: parsed.skipped })}` : '') +
      '.';
    submit.disabled = take === 0;
    submit.textContent = take ? t('imp.importN', { n: take }) : t('common.import');
    for (const f of folders) {
      const n = f.links.filter((l) => l.include).length;
      f.counter.textContent = f.target === 'skip' ? `${f.links.length}` : t('imp.nOfM', { n, total: f.links.length });
    }
  };

  applyDupRule();
  skipDups.addEventListener('change', () => {
    applyDupRule();
    folders.forEach((f) => f.fill?.());
    refresh();
  });

  const rows = folders.map((f) => {
    const select = el(
      'select',
      { class: 'field', 'aria-label': t('imp.targetFor', { name: f.folder.name }) },
      el('option', { value: 'new', selected: f.target === 'new' }, t('imp.newCategory', { name: f.folder.name })),
      overview.categories.map((c) => el('option', { value: `c:${c.id}`, selected: f.target === `c:${c.id}` }, t('imp.category', { name: categoryLabel(c) }))),
      el('option', { value: 'apps', selected: f.target === 'apps' }, t('group.apps')),
      el('option', { value: 'skip' }, t('imp.skip')),
    );
    select.addEventListener('change', () => {
      f.target = select.value;
      refresh();
    });

    f.counter = el('span', { class: 'hint' });
    const list = el('ul', { class: 'imp-links' });
    f.fill = () => {
      if (!list.childElementCount) return;
      list.replaceChildren(...f.links.map((l) => linkRow(l)));
    };
    const linkRow = (l) => {
      const box = el('input', { type: 'checkbox', checked: l.include });
      box.addEventListener('change', () => {
        l.include = box.checked;
        refresh();
      });
      return el(
        'li',
        {},
        el('label', { class: 'check imp-check' }, box, el('span', { class: 'imp-name' }, l.link.name), el('span', { class: 'hint imp-host' }, `${host(l.link.url)}${l.dup ? ` · ${t('imp.present')}` : ''}`)),
      );
    };
    const details = el('details', {}, el('summary', {}, t('imp.showEntries')), list);
    details.addEventListener('toggle', () => {
      if (details.open && !list.childElementCount) list.replaceChildren(...f.links.map((l) => linkRow(l)));
    });

    return el('div', { class: 'imp-folder' }, el('div', { class: 'row' }, el('strong', { class: 'imp-title' }, f.folder.name), f.counter), select, details);
  });

  const cancel = el('button', { class: 'btn', type: 'button' }, t('common.cancel'));
  cancel.addEventListener('click', () => dialog.close());

  const form = el(
    'form',
    { method: 'dialog' },
    el('h2', {}, t('imp.title')),
    el('p', { class: 'hint' }, t('imp.intro')),
    el('div', { class: 'imp-list' }, rows),
    pageSelect && el('label', {}, t('imp.onPage'), pageSelect),
    el('label', { class: 'check' }, skipDups, t('imp.skipDups')),
    el('label', { class: 'check' }, useIcons, t('imp.suggestIcons')),
    summary,
    error,
    el('div', { class: 'actions' }, cancel, submit),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    try {
      const names = useIcons.checked ? await loadIconNames() : [];
      const iconOf = (link) => link.icon || (names.length ? suggestIconFrom(names, link.name, link.url) : '');
      const apps = [];
      const groups = new Map();
      folders.forEach((f, i) => {
        if (f.target === 'skip') return;
        const picked = f.links.filter((l) => l.include).map((l) => l.link);
        if (f.target === 'apps') {
          apps.push(...picked.map((l) => ({ name: l.name, url: l.url, ...(l.url_ext && { url_ext: l.url_ext }), icon: iconOf(l), description: l.description, ...(pageSelect && { page_id: Number(pageSelect.value) }) })));
          return;
        }
        const key = f.target === 'new' ? `n:${i}` : f.target;
        if (!groups.has(key)) groups.set(key, f.target === 'new' ? { name: f.folder.name, ...(pageSelect && { page_id: Number(pageSelect.value) }), bookmarks: [] } : { id: Number(f.target.slice(2)), bookmarks: [] });
        groups.get(key).bookmarks.push(...picked.map((l) => ({ name: l.name, url: l.url, icon: iconOf(l) })));
      });
      const categories = [...groups.values()].filter((c) => c.bookmarks.length);
      const { take } = counts();
      await mutate('POST', '/api/import/bookmarks', { apps, categories });
      dialog.close();
      toast(t('imp.importedN', { n: take }));
    } catch (err) {
      error.textContent = t('imp.failed', { reason: err.message });
      refresh();
    }
  });

  dialog.replaceChildren(form);
  if (!dialog.open) dialog.showModal();
  refresh();
}
