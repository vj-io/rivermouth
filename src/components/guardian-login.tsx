'use client';
import { useEffect, useState } from 'react';
import { useGuardian } from './guardian-call';

export function GuardianLogin() {
  const { busy, said, call } = useGuardian();
  const [passcode, setPasscode] = useState(''), [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <div className="page grid gap-x-16 gap-y-8 pt-10 lg:grid-cols-2">
      <div className="measure">
        <h1 className="text-40 sm:text-64">The guardian&rsquo;s desk</h1>
        <p className="mt-4 text-21 leading-normal">A river&rsquo;s agent drafts. A guardian decides what goes. This is where complaints are read, changed, approved or thrown away, and where all mail can be stopped.</p>
      </div>
      <form method="post" className="h-fit max-w-md bg-land p-6 sm:p-8" onSubmit={async (e) => { e.preventDefault(); if (await call('POST', 'login', { passcode }, 'Signed in.')) setPasscode(''); }}>
        <label htmlFor="passcode" className="font-semibold">Passcode</label>
        <input id="passcode" type="password" autoComplete="current-password" required value={passcode} onChange={(e) => setPasscode(e.target.value)} className="field mt-1" />
        <button type="submit" disabled={!ready || busy} className="btn mt-4 w-full">{busy ? 'Checking…' : 'Open the desk'}</button>
        <p role="alert" className="mt-3 font-semibold text-magenta">{said && !said.ok ? said.text : ''}</p>
      </form>
    </div>
  );
}
