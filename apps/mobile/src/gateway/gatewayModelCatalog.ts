import type { HistoryPublicationAuthority } from './historyPublicationAuthority';
import { modelCatalogEntriesFromPayload } from './modelCommandProjection';
import type { ModelChoice } from './modelMatching';
import type { OpenClawClient } from './OpenClawClient';

type CatalogClient = Pick<OpenClawClient, 'listModels' | 'connectionRevision'>;
type CatalogScope = { activity: number; connection: number; read: number };

/**
 * The one owner of the configured model catalog that `:model` completion
 * offers. Every `models.list` read goes through it, whether it comes from
 * connect, resume, `:models` or `:model <x>`, and each fresh result replaces
 * the completion vocabulary. A result publishes only while the scene that
 * asked and the socket generation it was read on both still own it, and only
 * if no read that started later has already published.
 */
export class GatewayModelCatalog {
  constructor(
    private readonly client: CatalogClient,
    private readonly authority: { current: HistoryPublicationAuthority },
    private readonly publish: (choices: ModelChoice[]) => void,
  ) {}

  private started = 0;
  private published = 0;

  /** Reads the catalog for a command and publishes it to completion. Failures reach the caller and leave completion unchanged. */
  fetch() { return this.read(this.scope()); }

  /** Connect/resume load. A missing catalog leaves completion empty rather than offering another connection's models. */
  async load() {
    const scope = this.scope();
    try { await this.read(scope); } catch { if (this.owns(scope)) this.accept(scope, []); }
  }

  private async read(scope: CatalogScope) {
    const payload = await this.client.listModels();
    if (this.owns(scope)) this.accept(scope, modelCatalogEntriesFromPayload(payload));
    return payload;
  }

  private accept(scope: CatalogScope, choices: ModelChoice[]) {
    this.published = scope.read;
    this.publish(choices);
  }

  private scope(): CatalogScope {
    return { activity: this.authority.current.capture(), connection: this.client.connectionRevision, read: ++this.started };
  }

  private owns(scope: CatalogScope) {
    return scope.read > this.published && this.authority.current.owns(scope.activity) && this.client.connectionRevision === scope.connection;
  }
}
