import type {
  CatalogPortMessage,
  TriggerCatalogEntry,
  TriggerCatalogSnapshot,
} from '../domain/delivery/protocol';
import type { MacroRepository } from '../infrastructure/persistence/macro-repository';

export interface CatalogSubscriberPort {
  postMessage(message: CatalogPortMessage): void;
  readonly onDisconnect?: {
    addListener(listener: () => void): void;
  };
}

/**
 * Builds deterministic, metadata-only trigger catalogs.
 * Macro bodies, compiled HTML, and image bytes NEVER enter page frames.
 */
export class TriggerCatalogService {
  private readonly repo: MacroRepository;

  constructor(repo: MacroRepository) {
    this.repo = repo;
  }

  async buildEntries(): Promise<readonly TriggerCatalogEntry[]> {
    const macros = await this.repo.list();
    const entries: TriggerCatalogEntry[] = [];

    for (const macro of macros) {
      if (macro.trigger !== null) {
        entries.push({
          id: macro.id,
          trigger: macro.trigger,
          kind: macro.kind,
        });
      }
    }

    entries.sort((a, b) => a.trigger.localeCompare(b.trigger));
    return entries;
  }
}

export class TriggerCatalogCoordinator {
  private readonly catalogService: TriggerCatalogService;
  private readonly epoch: number;
  private revision = 0;
  private cachedSnapshot: TriggerCatalogSnapshot | null = null;
  private readonly ports = new Set<CatalogSubscriberPort>();
  private pendingPublish: Promise<TriggerCatalogSnapshot> | null = null;

  constructor(
    catalogService: TriggerCatalogService,
    epoch: number = Date.now(),
  ) {
    this.catalogService = catalogService;
    this.epoch = epoch;
  }

  getEpoch(): number {
    return this.epoch;
  }

  getConnectedPortCount(): number {
    return this.ports.size;
  }

  async connectPort(port: CatalogSubscriberPort): Promise<void> {
    this.ports.add(port);
    port.onDisconnect?.addListener(() => {
      this.ports.delete(port);
    });

    const snapshot = await this.ensureSnapshot();
    if (!this.ports.has(port)) {
      return;
    }

    this.safePost(port, {
      type: 'catalog:snapshot',
      snapshot,
    });
  }

  /**
   * Immediately invalidates every connected frame so no stale trigger can fire
   * during rebuild, then broadcasts the freshly built metadata snapshot.
   */
  async invalidateAndRepublish(): Promise<TriggerCatalogSnapshot> {
    this.cachedSnapshot = null;

    for (const port of Array.from(this.ports)) {
      this.safePost(port, {
        type: 'catalog:invalidate',
        epoch: this.epoch,
      });
    }

    const snapshot = await this.buildNextSnapshot();
    for (const port of Array.from(this.ports)) {
      this.safePost(port, {
        type: 'catalog:snapshot',
        snapshot,
      });
    }

    return snapshot;
  }

  private async ensureSnapshot(): Promise<TriggerCatalogSnapshot> {
    if (this.cachedSnapshot !== null) {
      return this.cachedSnapshot;
    }
    if (this.pendingPublish !== null) {
      return this.pendingPublish;
    }
    return this.buildNextSnapshot();
  }

  private async buildNextSnapshot(): Promise<TriggerCatalogSnapshot> {
    const task = (async () => {
      const entries = await this.catalogService.buildEntries();
      this.revision += 1;
      const snapshot: TriggerCatalogSnapshot = {
        epoch: this.epoch,
        revision: this.revision,
        entries,
      };
      this.cachedSnapshot = snapshot;
      return snapshot;
    })();

    this.pendingPublish = task;
    try {
      return await task;
    } finally {
      if (this.pendingPublish === task) {
        this.pendingPublish = null;
      }
    }
  }

  private safePost(
    port: CatalogSubscriberPort,
    message: CatalogPortMessage,
  ): void {
    try {
      port.postMessage(message);
    } catch {
      this.ports.delete(port);
    }
  }
}
