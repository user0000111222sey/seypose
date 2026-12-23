// Checks imported JSON before the app touches the current scene. Each function
// returns the path of the first bad value, or null. Only values that restoring
// would crash on or spread as NaN are required, so older files still load.

type Check = (value: unknown, path: string) => string | null;

const fail = (ok: boolean, path: string) => (ok ? null : path);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const num: Check = (v, p) => fail(typeof v === 'number' && Number.isFinite(v), p);
const str: Check = (v, p) => fail(typeof v === 'string', p);
const bool: Check = (v, p) => fail(typeof v === 'boolean', p);
const vec =
  (length: number): Check =>
  (v, p) =>
    fail(Array.isArray(v) && v.length === length && v.every((n) => num(n, p) === null), p);
const vec3 = vec(3);
const quat = vec(4);

const optional =
  (check: Check): Check =>
  (v, p) =>
    v === undefined || v === null ? null : check(v, p);

const shape =
  (fields: Record<string, Check>): Check =>
  (v, p) => {
    if (!isObject(v)) return p || 'root';
    for (const [key, check] of Object.entries(fields)) {
      const bad = check(v[key], p ? `${p}.${key}` : key);
      if (bad) return bad;
    }
    return null;
  };

const mapOf =
  (check: Check): Check =>
  (v, p) => {
    if (!isObject(v)) return p;
    for (const [key, value] of Object.entries(v)) {
      const bad = check(value, `${p}.${key}`);
      if (bad) return bad;
    }
    return null;
  };

const listOf =
  (check: Check): Check =>
  (v, p) => {
    if (!Array.isArray(v)) return p;
    for (let i = 0; i < v.length; i++) {
      const bad = check(v[i], `${p}[${i}]`);
      if (bad) return bad;
    }
    return null;
  };

const object = shape({});
const hands = shape({ left: object, right: object });

const ik = shape({
  limbBlend: mapOf(num),
  pinned: mapOf(bool),
  effectorRotations: optional(mapOf(quat)),
  targets: optional(mapOf(vec3)),
  spineAdjust: optional(mapOf(num)),
});

const character = shape({
  id: str,
  name: str,
  sourceType: str,
  libraryCharacterId: optional(str),
  rig: shape({ slotToBoneName: mapOf(str) }),
  ik,
  proportions: mapOf(num),
  shapeKeys: optional(mapOf(num)),
  hands,
  rootPosition: vec3,
  rootRotation: quat,
  hipsPosition: vec3,
  boneRotations: mapOf(quat),
});

const view = shape({ position: vec3, target: vec3 });

const scene = shape({
  characters: listOf(character),
  camera: shape({
    fov: num,
    roll: num,
    orthographic: bool,
    renderCameraState: shape({ position: vec3, target: vec3, fov: num, roll: num }),
    bookmarks: listOf(() => null),
    overlays: object,
  }),
  viewportCamera: view,
  lights: optional(listOf(shape({ id: str, type: str, position: vec3, target: vec3, intensity: num }))),
  environment: object,
  display: optional(object),
  props: optional(listOf(shape({ id: str, dataId: str, position: vec3, rotation: quat }))),
  propDataMap: optional(mapOf(object)),
});

const pose = shape({
  bones: mapOf(quat),
  hipsPosition: optional(vec3),
  rootPosition: optional(vec3),
  rootRotation: optional(quat),
  proportions: optional(mapOf(num)),
  ik: optional(object),
  hands: optional(object),
});

export function sceneProblem(data: unknown): string | null {
  if (!isObject(data) || data.schema !== 'figurestudio.scene') return 'schema';
  if (data.version !== 1) return 'version';
  return scene(data, '');
}

export function poseProblem(data: unknown): string | null {
  if (!isObject(data) || data.schema !== 'figurestudio.pose') return 'schema';
  if (data.version !== 1) return 'version';
  return pose(data, '');
}
