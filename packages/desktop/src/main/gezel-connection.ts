import type { KitAppClient, KitConnection } from '@bendyline/gezel-app-kit/host';
import type {
  DesktopEmbeddingConnection,
  DesktopEmbeddingOptions,
} from '@bendyline/gezel-app-sdk/host';

/** What the kit knows of a connection, and what else Gloren asks Gezel for. */
export interface GezelConnection extends KitConnection {
  readonly app: KitAppClient & Pick<DesktopEmbeddingConnection['app'], 'embeddings'>;
}

type Connect = (
  options: DesktopEmbeddingOptions,
  request: { interactive: boolean },
) => Promise<GezelConnection>;

/** For somebody who allowed Gloren in their Gezel before it asked for catalogs. */
export const NO_CATALOGS_ALLOWED =
  'Your Gezel lets Gloren use its models, but not its catalogs. To be asked for them, choose “Use built-in AI”, and then connect to your Gezel again.';

/**
 * Connect with everything that Gloren uses. A yes from before it used catalogs does not cover them,
 * and only the person can say another. Asked for both, Gezel would refuse, and Gloren would go on with
 * the AI inside it and without their models. So until they are asked, it keeps to what they allowed.
 */
export async function connectGezel(
  connect: Connect,
  options: DesktopEmbeddingOptions,
  { interactive }: { interactive: boolean },
): Promise<GezelConnection> {
  const all = { ...options, knowledge: true };
  if (!interactive && (await options.tokenStorage?.load?.(options.appId))) {
    // Without a host of its own, it says when it could not connect to theirs.
    const { host: _host, ...theirs } = all;
    const attempt = (one: DesktopEmbeddingOptions) =>
      connect(one, { interactive }).catch(() => null);
    const whole = await attempt(theirs);
    if (whole) return whole;
    const models = await attempt({ ...theirs, knowledge: false });
    if (models) return { ...models, knowledgeUnavailable: NO_CATALOGS_ALLOWED };
  }
  return connect(all, { interactive });
}
