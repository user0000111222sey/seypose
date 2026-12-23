import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createDefaultCharacterData,
  useStudioStore,
} from '../store/useStudioStore';
import { poseProblem, sceneProblem } from './sceneValidation';

function sample() {
  const st = useStudioStore.getState();
  const zero: [number, number, number] = [0, 0, 0];
  const q: [number, number, number, number] = [0, 0, 0, 1];
  const character = createDefaultCharacterData(
    'c1',
    'X Bot',
    'fbx',
    { status: 'mixamo', slotToBoneName: { Head: 'mixamorigHead' } } as never,
    { leftHand: zero } as never,
    { leftHand: q } as never
  );
  return JSON.parse(
    JSON.stringify({
      schema: 'figurestudio.scene',
      version: 1,
      characters: [character],
      activeCharacterId: 'c1',
      camera: st.camera,
      viewportCamera: st.viewportCamera,
      lights: st.lights,
      environment: st.environment,
      display: st.display,
      props: [],
      propDataMap: {},
    })
  );
}

describe('scene validation', () => {
  it('accepts a scene the app writes, with optional parts missing too', () => {
    assert.equal(sceneProblem(sample()), null);
    const old = sample();
    delete old.props;
    delete old.propDataMap;
    delete old.display;
    assert.equal(sceneProblem(old), null);
  });

  it('names the first missing or wrongly typed value', () => {
    const cases: [string, (s: ReturnType<typeof sample>) => void][] = [
      ['viewportCamera', (s) => delete s.viewportCamera],
      ['camera', (s) => delete s.camera],
      ['characters[0].ik', (s) => delete s.characters[0].ik],
      ['characters[0].rig', (s) => delete s.characters[0].rig],
      ['characters[0].rootPosition', (s) => delete s.characters[0].rootPosition],
      // NaN is written to JSON as null
      ['characters[0].rootPosition', (s) => (s.characters[0].rootPosition = [0, null, 0])],
      ['camera.fov', (s) => (s.camera.fov = '50')],
    ];
    for (const [expected, breakIt] of cases) {
      const data = sample();
      breakIt(data);
      assert.equal(sceneProblem(data), expected);
    }
  });

  it('rejects poses with broken rotations', () => {
    const pose = { schema: 'figurestudio.pose', version: 1, bones: { Head: [0, 0, 0, 1] } };
    assert.equal(poseProblem(pose), null);
    assert.equal(poseProblem({ ...pose, bones: { Head: [0, 0, 1] } }), 'bones.Head');
    assert.equal(poseProblem({ ...pose, hipsPosition: [0, NaN, 0] }), 'hipsPosition');
  });
});
