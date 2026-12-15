import type { AliasSelection, AliasTarget } from './aliases.ts';
import type { ModelPricing } from '@floway-dev/pricing';
import type {
  ChatModelInfo,
  InputModality,
  Modality,
  ModelEndpoints,
  ModelKind,
  ModelLimits,
  OpaqueBlobCompatibilityScope,
} from '@floway-dev/upstream-shared';

// Alias provenance attached to a `/v1/models` entry that the gateway
// synthesized from an operator-defined alias rather than fetched from an
// upstream catalog. `targets` is the configured target list — projected
// as-is on admin surfaces and filtered to the caller-reachable subset on
// data-plane / non-admin surfaces. The alias's `kind` and `name` live on
// the enclosing `PublicModel` (`kind`, `id`); every alias-synthesized row
// puts the alias name on its outer `id` and the alias kind on its outer
// `kind`, so the sidecar avoids duplicating them.
export interface PublicModelAliasedFrom {
  selection: AliasSelection;
  targets: AliasTarget[];
}

// Partial models.dev metadata derived only from the public catalog row.
// https://github.com/anomalyco/models.dev/blob/1022d3572c8ead5d11c1cf67e3020de90b3189f7/packages/core/src/schema.ts#L33-L70
export type ModelsDevReasoningOption =
  | { type: 'effort'; values: string[] }
  | { type: 'budget_tokens'; min?: number; max?: number };

export interface ModelsDevModel {
  name: string;
  limit?: { context?: number; input?: number; output?: number };
  modalities?: { input: InputModality[]; output: Modality[] };
  reasoning?: true;
  reasoning_options?: ModelsDevReasoningOption[];
}

// https://github.com/farion1231/cc-switch/blob/bb6c66b1df6c885edbe4343ac43ce81c561c8a29/src/lib/modelMetadata.ts#L333-L403
export interface PublicModelInfo {
  meta: {
    capabilities?: { vision: boolean; vision_source: 'upstream' };
    models_dev: ModelsDevModel;
  };
}

// Public DTO served at /v1/models and /models. Single superset shape — OpenAI's
// and Anthropic's /models field names do not overlap, so one payload satisfies
// both client shapes.
export interface PublicModel {
  // OpenAI fields
  id: string;
  object: 'model';
  owned_by?: string;
  created?: number;
  // Anthropic fields
  type: 'model';
  display_name: string;
  created_at?: string;
  // Non-standard extra fields below.
  limits: ModelLimits;
  kind: ModelKind;
  // The merged upstream wire surface: the union of the endpoint keys the
  // contributing upstreams expose natively, and on an alias-synthesized row
  // the union across the alias's currently-available targets, so every key
  // advertised here is served natively by at least one of them. It is not a
  // list of client-callable Floway routes. Translation widens the callable
  // chat surface past the listed keys — a chat source protocol reaches any
  // candidate carrying one of its preferred chat targets. The non-chat keys
  // (`openaiCompletions`, `openaiEmbeddings`, `openaiImagesGenerations`,
  // `openaiImagesEdits`, `rerank`, `openaiAudioTranscriptions`, `decision`)
  // are callable exactly where they appear.
  endpoints: ModelEndpoints;
  pricing?: ModelPricing;
  chat?: ChatModelInfo;
  opaqueBlobCompatibilityScope: OpaqueBlobCompatibilityScope;
  // Present only on entries the gateway synthesized from an operator-defined
  // alias; absent for entries that came from an upstream catalog.
  aliasedFrom?: PublicModelAliasedFrom;
  // models.dev metadata for data-plane model lists; omitted by the dashboard.
  info?: PublicModelInfo;
  // Sidecar flag carried only on entries that are addressable-but-not-
  // listed: ids the data plane accepts (via `modelPrefix.addressable`
  // alternates) but that do NOT appear in the default `/v1/models`
  // payload. Absent on every default-listed row and on alias rows — both
  // are part of the public catalog. The field surfaces only on
  // `/api/models?include_unlisted=true` rows that the dashboard's alias
  // edit combobox shows alongside the listed catalog. Wire shape is
  // intentionally `unlisted?: true` — boolean would add a wire byte to
  // every listed row for no caller benefit.
  unlisted?: true;
}

export interface PublicModelsResponse {
  // OpenAI container
  object: 'list';
  // Anthropic container
  has_more: false;
  first_id: string | null;
  last_id: string | null;
  data: PublicModel[];
}
