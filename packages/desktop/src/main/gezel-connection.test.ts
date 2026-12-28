import type { DesktopEmbeddingOptions } from '@bendyline/gezel-app-sdk/host';
import { expect, it } from 'vitest';
import type { GezelConnection } from './gezel-connection.ts';
import { NO_CATALOGS_ALLOWED, connectGezel } from './gezel-connection.ts';

type Mode = 'installed' | 'hosted';

/** A Gezel that allowed some of it, or that does not run. */
function gezel(allowed: 'all' | 'models' | 'nothing', token: string | null) {
  const asked: { knowledge: boolean | undefined; canHost: boolean }[] = [];
  const connect = async ({ knowledge, host }: DesktopEmbeddingOptions) => {
    asked.push({ knowledge, canHost: host !== undefined });
    const isAllowed = allowed === 'all' || (allowed === 'models' && !knowledge);
    if (token && isAllowed) return { mode: 'installed' as Mode } as unknown as GezelConnection;
    if (!host) throw new Error('refused');
    return { mode: 'hosted' as Mode } as unknown as GezelConnection;
  };
  const options: DesktopEmbeddingOptions = {
    appId: 'gloren',
    appName: 'Gloren',
    host: { home: 'home' },
    tokenStorage: { load: async () => token, save: async () => {} },
  };
  const go = (interactive = false) => connectGezel(connect, options, { interactive });
  return { asked, go };
}

it('takes the Gezel of the person with its catalogs, once they allowed both', async () => {
  const { asked, go } = gezel('all', 'token');
  expect(await go()).toEqual({ mode: 'installed' });
  expect(asked).toEqual([{ knowledge: true, canHost: false }]);
});

it('stays with their Gezel when they allowed only its models, and says what is missing', async () => {
  const { go } = gezel('models', 'token');
  expect(await go()).toEqual({ mode: 'installed', knowledgeUnavailable: NO_CATALOGS_ALLOWED });
});

it('asks for both when the person connects it themselves', async () => {
  const { asked, go } = gezel('models', 'token');
  await go(true);
  expect(asked).toEqual([{ knowledge: true, canHost: true }]);
});

it('runs its own AI when theirs is not there, or was never connected', async () => {
  expect(await gezel('nothing', 'token').go()).toEqual({ mode: 'hosted' });
  const { asked, go } = gezel('all', null);
  expect(await go()).toEqual({ mode: 'hosted' });
  expect(asked).toEqual([{ knowledge: true, canHost: true }]);
});
