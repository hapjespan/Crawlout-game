// @crawlout/render: three.js WebGPURenderer (WebGL2 fallback). Reads snapshots only, via @crawlout/protocol.
export {
  createRenderer,
  type CreateRendererOptions,
  type CrawloutRenderer,
  type PickResult,
  type PlacementPreview,
  type RenderBackend,
  type WaterInfo,
  type LayerStats,
  type SetTerrainOptions,
  ALBEDO_GAIN_RANGE,
} from './renderer.js';
export { type ShadowQuality } from './shadows/sunShadow.js';
export {
  albedoUv,
  validateAlbedoLayout,
  AlbedoLayoutError,
  type AlbedoSeam,
  type AlbedoTap,
  type TerrainAlbedoLayout,
  type TerrainAlbedoTile,
} from './terrain/albedoLayout.js';
export {
  parseWaterMask,
  WaterMaskError,
  type WaterMask,
  type WaterMaskInput,
  type WaterOptions,
} from './water/waterMask.js';
export { type TerrainChunkOptions } from './terrain/terrainChunks.js';
export {
  SnapshotParseError,
  type SnapshotView,
  type SnapshotEntities,
  type SnapshotEvents,
} from './snapshot/parse.js';
export { type InterpolatedFrame } from './snapshot/interpolate.js';
export { createGridTerrain, type TerrainGeometry, type TerrainHit } from './terrain/heightField.js';
export { type TerrainDetailOptions } from './terrain/terrainRefine.js';
export {
  type TerrainTextureOptions,
  type TerrainTextureStatus,
} from './terrain/terrainTextures.js';
export { type BuildingAssetStatus } from './structures/buildingAssets.js';
export { type ScreenRect, type BoxSelectOptions, type PickShape } from './picking/selection.js';
export {
  RtsCameraController,
  type RtsCameraOptions,
  type RtsCameraBounds,
  type PanDirection,
} from './camera/rtsCamera.js';
export { type FrameStats } from './perf/perfOverlay.js';
export { type TriangleBreakdown } from './perf/triangleBreakdown.js';
export { type FramePhase, type FrameTimings } from './perf/frameProfile.js';
export { type RenderProp } from './props/propLayer.js';
export { PROP_CATEGORIES, type PropCategory } from './props/propCategory.js';
export { type ThinTier } from './props/propThinning.js';
export { type WindSpec } from './props/propWind.js';
export {
  type PropSourceOptions,
  type PropAssetStatus,
  type PropOrigin,
} from './props/propAssets.js';
export { type PropKind } from './props/propFit.js';
export { CLIPS } from './units/rig.js';
export {
  type UnitAssetConfig,
  type UnitAssetOptions,
  type UnitAssetStatus,
} from './units/unitAssets.js';
export { type AttachmentStatus } from './units/attachmentAssets.js';
export { type TeamMaskSource } from './units/gltfUnitGeometry.js';
export { type RigidUnitStatus } from './units/rigidUnitAssets.js';
export { type RigidUnitSource } from './units/rigidUnitLayer.js';
export { type RigidAssetEntry } from './units/rigidUnitManifest.js';
export { type RigidPose, type RigidMotionParams } from './units/rigidMotion.js';
export {
  classifyTypeId,
  buildingTypeId,
  ENTITY_KIND,
  TYPE_ID_BUILDING_FIRST,
  type EntityKind,
} from './entities/typeIds.js';
export { snapFootprintCenter, type Footprint, type FootprintLookup } from './entities/footprint.js';
export { type DataTexturePrecision } from './gpu/dataTextures.js';
