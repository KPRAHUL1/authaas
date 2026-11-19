/**
 * Server-rendered pages for "Acme Notes", a fictional product that signs users in with AuthaaS.
 * Every dynamic value goes through `esc`.
 */

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface ViewUser {
  name?: string;
  email?: string;
  sub: string;
}

export interface Note {
  id: string;
  text: string;
  createdAt: Date;
}

const btn =
  'inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700';
const btnGhost =
  'inline-flex items-center justify-center rounded-lg border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50';
const card = 'rounded-2xl border border-slate-200 bg-white p-6';

const logo = `<a href="/" class="flex items-center gap-2 font-semibold text-slate-900">
  <span class="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">A</span>
  Acme Notes</a>`;

function layout(title: string, body: string, user?: ViewUser) {
  const nav = user
    ? `<nav class="flex items-center gap-5 text-sm text-slate-600">
        <a href="/app" class="hover:text-slate-900">Notes</a>
        <a href="/app/profile" class="hover:text-slate-900">Profile</a>
        <a href="/app/settings" class="hover:text-slate-900">Settings</a>
        <form method="post" action="/logout"><button id="logout" class="${btnGhost} py-1.5 text-sm">Sign out</button></form>
      </nav>`
    : `<a href="/login" class="${btn} py-1.5 text-sm">Sign in</a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(title)} · Acme Notes</title>
<link rel="stylesheet" href="/styles.css"></head>
<body class="min-h-screen bg-white text-slate-900 antialiased">
<header class="border-b border-slate-200"><div class="mx-auto flex h-16 max-w-5xl items-center justify-between px-4">${logo}${nav}</div></header>
<main class="mx-auto max-w-5xl px-4 py-10">${body}</main>
<footer class="border-t border-slate-100 py-6 text-center text-xs text-slate-500">
  Acme Notes is a demo app. Sign-in is provided by AuthaaS.
</footer></body></html>`;
}

export function landingPage(user?: ViewUser) {
  const cta = user
    ? `<a href="/app" class="${btn} px-6 py-3">Open your notes</a>`
    : `<a href="/login" id="login" class="${btn} px-6 py-3">Sign in with AuthaaS</a>`;
  const features = [
    ['No passwords', 'Sign in with your fingerprint, face or screen lock.'],
    ['Private by default', 'Your notes are tied to your account and nobody else’s.'],
    ['Works everywhere', 'Synced passkeys follow you across your devices.'],
  ]
    .map(
      ([t, d]) =>
        `<div class="${card}"><h3 class="font-semibold">${t}</h3><p class="mt-2 text-slate-600">${d}</p></div>`,
    )
    .join('');
  return layout(
    'Notes without passwords',
    `<section class="py-12 text-center">
      <p class="text-sm font-semibold tracking-wide text-indigo-600 uppercase">Demo app</p>
      <h1 class="mx-auto mt-3 max-w-2xl text-4xl font-semibold tracking-tight sm:text-5xl">Your notes, protected by a passkey.</h1>
      <p class="mx-auto mt-5 max-w-xl text-lg text-slate-600">Acme Notes is a sample product that uses AuthaaS for sign-in. Create an account in seconds, with no password to remember.</p>
      <div class="mt-8 flex justify-center gap-3">${cta}</div>
    </section>
    <section class="mt-6 grid gap-6 md:grid-cols-3">${features}</section>`,
    user,
  );
}

export function dashboardPage(user: ViewUser, notes: Note[]) {
  const list = notes.length
    ? `<ul class="flex flex-col gap-3">${notes
        .map(
          (n) => `<li class="${card} flex items-start justify-between gap-4 py-4">
            <div><p class="whitespace-pre-wrap">${esc(n.text)}</p>
            <p class="mt-1 text-xs text-slate-500">${esc(n.createdAt.toLocaleString())}</p></div>
            <form method="post" action="/app/notes/${esc(n.id)}/delete">
              <button class="text-sm text-slate-500 hover:text-red-600" aria-label="Delete note">Delete</button></form>
          </li>`,
        )
        .join('')}</ul>`
    : `<p class="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500">No notes yet. Write your first one above.</p>`;
  return layout(
    'Your notes',
    `<h1 id="welcome" class="text-2xl font-semibold">Welcome back${user.name ? `, ${esc(user.name)}` : ''}.</h1>
    <p class="mt-1 text-slate-600">Only you can see these notes.</p>
    <form method="post" action="/app/notes" class="mt-6 flex flex-col gap-3 sm:flex-row">
      <label class="sr-only" for="note">New note</label>
      <textarea id="note" name="text" required maxlength="2000" rows="2" placeholder="Write a note…"
        class="flex-1 rounded-lg border border-slate-300 px-3 py-2 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100"></textarea>
      <button class="${btn} self-start">Add note</button>
    </form>
    <div class="mt-8">${list}</div>`,
    user,
  );
}

export function profilePage(
  user: ViewUser,
  info: { expiresAt?: number; refreshedAt?: Date; hasRefresh: boolean },
) {
  const rows = [
    ['Name', user.name ? esc(user.name) : '<span class="text-slate-400">Not shared</span>'],
    ['Email', `<span id="email">${user.email ? esc(user.email) : 'none'}</span>`],
    ['User ID (sub)', `<code id="sub" class="break-all">${esc(user.sub)}</code>`],
    [
      'Access token expires',
      info.expiresAt ? esc(new Date(info.expiresAt * 1000).toLocaleTimeString()) : '—',
    ],
  ]
    .map(
      ([k, v]) =>
        `<div class="grid gap-1 border-b border-slate-100 py-3 sm:grid-cols-[200px_1fr]"><dt class="text-slate-500">${k}</dt><dd>${v}</dd></div>`,
    )
    .join('');
  return layout(
    'Profile',
    `<h1 class="text-2xl font-semibold">Profile</h1>
    <p class="mt-1 text-slate-600">What Acme Notes received from AuthaaS when you signed in.</p>
    <dl class="${card} mt-6">${rows}</dl>
    <div class="${card} mt-6">
      <h2 class="font-semibold">Session</h2>
      <p class="mt-1 text-slate-600">Acme Notes keeps you signed in with a rotating refresh token.</p>
      ${info.refreshedAt ? `<p id="refreshed" class="mt-3 text-sm text-emerald-700">Tokens refreshed at ${esc(info.refreshedAt.toLocaleTimeString())}</p>` : ''}
      ${info.hasRefresh ? `<form method="post" action="/app/refresh" class="mt-4"><button id="refresh" class="${btnGhost}">Refresh tokens now</button></form>` : ''}
    </div>`,
    user,
  );
}

export function settingsPage(user: ViewUser, portalOrigin: string) {
  return layout(
    'Settings',
    `<h1 class="text-2xl font-semibold">Settings</h1>
    <div class="${card} mt-6">
      <h2 class="font-semibold">Sign-in and security</h2>
      <p class="mt-1 text-slate-600">Passkeys, recovery methods, sessions and connected apps are managed in your AuthaaS account, not by Acme Notes.</p>
      <a href="${esc(portalOrigin)}/account" class="${btnGhost} mt-4">Manage your AuthaaS account</a>
    </div>
    <div class="${card} mt-6">
      <h2 class="font-semibold">Sign out</h2>
      <p class="mt-1 text-slate-600">Ends your Acme Notes session and your AuthaaS session on this browser.</p>
      <form method="post" action="/logout" class="mt-4"><button class="${btn}">Sign out</button></form>
    </div>`,
    user,
  );
}

export function errorPage(title: string, message: string, user?: ViewUser) {
  return layout(
    title,
    `<div class="${card} mx-auto max-w-lg text-center">
      <h1 class="text-xl font-semibold">${esc(title)}</h1>
      <p class="mt-2 text-slate-600">${esc(message)}</p>
      <a href="/" class="${btnGhost} mt-6">Back to home</a>
    </div>`,
    user,
  );
}
