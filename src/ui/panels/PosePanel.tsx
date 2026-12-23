import React, { useState } from 'react';
import {
  Activity,
  Bone,
  FlipHorizontal2,
  Hand,
  Lock,
  MoveVertical,
  RotateCcw,
  Unlock,
} from 'lucide-react';
import { studioController } from '../../core/studioController';
import type { FingerName, HandPreset, HandSide } from '../../core/types';
import { useStudioStore } from '../../store/useStudioStore';
import {
  FilterGroup,
  Row,
  Section,
  Segmented,
  SelectField,
  SliderRow,
  TogglePairRow,
  ToggleRow,
} from './PanelPrimitives';

const FINGERS: Array<{ key: FingerName; label: string }> = [
  { key: 'thumb', label: 'Thumb' },
  { key: 'index', label: 'Index' },
  { key: 'middle', label: 'Middle' },
  { key: 'ring', label: 'Ring' },
  { key: 'pinky', label: 'Pinky' },
];

export const PosePanel: React.FC = () => {
  const [handSide, setHandSide] = useState<HandSide>('left');
  const {
    characters,
    activeCharacterId,
    selection,
    mirrorMode,
    anatomicalLimits,
    snapIKOnRelease,
    display,
    setSelection,
    setMirrorMode,
    setAnatomicalLimits,
    setSnapIKOnRelease,
    updateDisplay,
    updateCharacter,
    togglePinTarget,
    updateCharacterHand,
    pushHistory,
  } = useStudioStore();

  const char = characters.find((c) => c.id === activeCharacterId);
  if (!char) {
    return (
      <div className="p-3 text-[12px] text-[#9b9ba1]">
        Select or add a character to begin posing.
      </div>
    );
  }

  const handState = char.hands[handSide];
  const avgCurl =
    (handState.curl.thumb +
      handState.curl.index +
      handState.curl.middle +
      handState.curl.ring +
      handState.curl.pinky) /
    5;
  const avgSpread =
    (handState.spread.thumb +
      handState.spread.index +
      handState.spread.middle +
      handState.spread.ring +
      handState.spread.pinky) /
    5;

  return (
    <div>
      {/* 1. Rig & Bone Selection */}
      <Section id="pose_rig" title="Rig & Symmetry" icon={<Bone className="w-3.5 h-3.5" />}>
        <TogglePairRow
          labelLeft="Joint Limits"
          checkedLeft={anatomicalLimits}
          onChangeLeft={(v) => setAnatomicalLimits(v)}
          labelRight="Mirror (M)"
          checkedRight={mirrorMode}
          onChangeRight={(v) => setMirrorMode(v)}
        />
        <ToggleRow
          label="Show FK Dots"
          checked={display.showJointHandles}
          hint="Off by default in FK mode; click mesh directly to select a bone"
          onChange={(v) => {
            updateDisplay({ showJointHandles: v });
            studioController.sceneManager?.syncAllCharacterHandles();
            studioController.sceneManager?.syncSelectionGizmo();
            studioController.sceneManager?.requestRender();
          }}
        />
        <Row label="Active Bone" hint="Shift: Parent · Alt: Child">
          <SelectField
            ariaLabel="Select Bone"
            value={selection?.kind === 'bone' ? selection.boneName : ''}
            options={[
              { value: '', label: '— Pick bone —' },
              ...char.rig.availableBoneNames.map((b) => ({ value: b, label: b })),
            ]}
            onChange={(boneName) => {
              if (boneName) {
                setSelection({ kind: 'bone', characterId: char.id, boneName });
                studioController.sceneManager?.syncSelectionGizmo();
              }
            }}
          />
          <button
            type="button"
            title={`Select ${handSide === 'left' ? 'Left' : 'Right'} Hand / Fingers`}
            onClick={() => {
              const prefix = handSide === 'left' ? 'Left' : 'Right';
              const targetSlot = char.rig.hasFingers ? `${prefix}HandIndex1` : `${prefix}Hand`;
              const boneName =
                char.rig.slotToBoneName[targetSlot] ?? char.rig.slotToBoneName[`${prefix}Hand`];
              if (boneName) {
                setSelection({ kind: 'bone', characterId: char.id, boneName });
                studioController.sceneManager?.syncSelectionGizmo();
              }
            }}
            className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-sky-300 shrink-0 cursor-pointer"
          >
            {handSide === 'left' ? 'L Hand' : 'R Hand'}
          </button>
        </Row>
        <Row label="Mirror Pose">
          <div className="grid grid-cols-3 gap-[2px] w-full">
            <button
              type="button"
              onClick={() => studioController.mirrorPose(char.id, 'LtoR')}
              className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#e6e8ee] flex items-center justify-center gap-1 cursor-pointer"
            >
              <FlipHorizontal2 className="w-3 h-3" />
              L→R
            </button>
            <button
              type="button"
              onClick={() => studioController.mirrorPose(char.id, 'RtoL')}
              className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#e6e8ee] flex items-center justify-center gap-1 cursor-pointer"
            >
              R→L
            </button>
            <button
              type="button"
              onClick={() => studioController.mirrorPose(char.id, 'flip')}
              className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#e6e8ee] flex items-center justify-center cursor-pointer"
            >
              Flip
            </button>
          </div>
        </Row>
      </Section>

      {/* 2. Constraints & Pins (Unified hybrid solver — no IK/FK split) */}
      <Section id="pose_ik" title="Constraints & Pins" icon={<Activity className="w-3.5 h-3.5" />}>
        {char.rig.status === 'unknown' ? (
          <p className="text-[11px] text-[#9b9ba1] py-0.5">
            Unknown rig detected — map bones in Char tab to unlock full-body constraints.
          </p>
        ) : (
          <>
            <ToggleRow
              label="Snap back when out of reach"
              checked={snapIKOnRelease}
              hint="When released beyond limb/finger reach, smoothly returns to wrist, ankle, or fingertip"
              onChange={(v) => setSnapIKOnRelease(v)}
            />
            <TogglePairRow
              labelLeft="Floor (y ≥ 0)"
              checkedLeft={char.ik.floorContact ?? true}
              onChangeLeft={(v) => {
                updateCharacter(char.id, { ik: { ...char.ik, floorContact: v } });
                studioController.sceneManager?.syncAllCharactersState();
              }}
              labelRight="Balance COM"
              checkedRight={display.showCenterOfMass}
              onChangeRight={(v) => {
                updateDisplay({ showCenterOfMass: v });
                studioController.sceneManager?.syncAllCharacterHandles();
              }}
            />
            <SliderRow
              label="Hips Follow"
              value={Math.round((char.ik.hipsFollow ?? 0.5) * 100)}
              min={0}
              max={100}
              step={5}
              decimals={0}
              unit="%"
              onCommit={() => pushHistory('Hips follow')}
              onChange={(v) =>
                updateCharacter(char.id, {
                  ik: { ...char.ik, hipsFollow: v / 100 },
                })
              }
            />
            <Row label="Pin Targets">
              <div className="grid grid-cols-4 gap-[2px] w-full">
                {(
                  [
                    ['leftHand', 'L.Hnd'],
                    ['rightHand', 'R.Hnd'],
                    ['leftFoot', 'L.Ft'],
                    ['rightFoot', 'R.Ft'],
                  ] as const
                ).map(([key, short]) => {
                  const pinned = char.ik.pinned[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      title={`Pin ${key}`}
                      onClick={() => {
                        togglePinTarget(char.id, key);
                        studioController.sceneManager?.syncAllCharacterHandles();
                      }}
                      className={`prop-field px-1 rounded-[4px] border text-[10.5px] flex items-center justify-center gap-0.5 cursor-pointer ${
                        pinned
                          ? 'bg-[#FF9500]/20 border-[#FF9500] text-[#FF9500] font-semibold'
                          : 'bg-[#2b2b2e] hover:bg-[#343437] border-[#3a3a3d] text-[#9b9ba1]'
                      }`}
                    >
                      {pinned ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5" />}
                      <span>{short}</span>
                    </button>
                  );
                })}
              </div>
            </Row>

            {char.ik.enabled && (
              <Row label="Grab Handle">
                <div className="grid grid-cols-2 gap-[2px] w-full">
                  <button
                    type="button"
                    onClick={() => {
                      setSelection({ kind: 'ik', characterId: char.id, targetKey: 'hips' });
                      studioController.sceneManager?.syncSelectionGizmo();
                    }}
                    className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#FF9500] cursor-pointer"
                  >
                    Hips
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelection({ kind: 'ik', characterId: char.id, targetKey: 'chest' });
                      studioController.sceneManager?.syncSelectionGizmo();
                    }}
                    className="prop-field px-1.5 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-orange-300 cursor-pointer"
                  >
                    Chest
                  </button>
                </div>
              </Row>
            )}
          </>
        )}
      </Section>

      {/* 3. Spine & Chest */}
      <Section
        id="pose_spine"
        title="Spine & Chest"
        icon={<MoveVertical className="w-3.5 h-3.5" />}
        defaultOpen={false}
      >
        <SliderRow
          label="Bend"
          hint="Forward / Back"
          value={char.ik.spineAdjust.bend}
          min={-45}
          max={45}
          step={1}
          decimals={0}
          unit="°"
          onCommit={() => pushHistory('Spine bend')}
          onChange={(v) => {
            const next = { ...char.ik.spineAdjust, bend: v };
            updateCharacter(char.id, { ik: { ...char.ik, spineAdjust: next } });
            studioController.sceneManager?.applySpineSliders(
              char.id,
              next.bend,
              next.twist,
              next.lean
            );
          }}
        />
        <SliderRow
          label="Twist"
          hint="Yaw"
          value={char.ik.spineAdjust.twist}
          min={-45}
          max={45}
          step={1}
          decimals={0}
          unit="°"
          onCommit={() => pushHistory('Spine twist')}
          onChange={(v) => {
            const next = { ...char.ik.spineAdjust, twist: v };
            updateCharacter(char.id, { ik: { ...char.ik, spineAdjust: next } });
            studioController.sceneManager?.applySpineSliders(
              char.id,
              next.bend,
              next.twist,
              next.lean
            );
          }}
        />
        <SliderRow
          label="Lean"
          hint="Side Tilt"
          value={char.ik.spineAdjust.lean}
          min={-35}
          max={35}
          step={1}
          decimals={0}
          unit="°"
          onCommit={() => pushHistory('Spine lean')}
          onChange={(v) => {
            const next = { ...char.ik.spineAdjust, lean: v };
            updateCharacter(char.id, { ik: { ...char.ik, spineAdjust: next } });
            studioController.sceneManager?.applySpineSliders(
              char.id,
              next.bend,
              next.twist,
              next.lean
            );
          }}
        />
        <SliderRow
          label="Head Stiffness"
          value={char.ik.spineStiffness ?? 0.35}
          min={0}
          max={1}
          step={0.05}
          decimals={2}
          onCommit={() => pushHistory('Spine stiffness')}
          onChange={(v) => {
            updateCharacter(char.id, { ik: { ...char.ik, spineStiffness: v } });
          }}
        />
      </Section>

      {/* 4. Hand Poser */}
      <Section
        id="pose_hands"
        title="Hand Poser"
        icon={<Hand className="w-3.5 h-3.5" />}
        defaultOpen={false}
      >
        {!char.rig.hasFingers ? (
          <p className="text-[11px] text-[#9b9ba1] py-0.5">
            No finger bones detected on this rig.
          </p>
        ) : (
          <>
            <Row label="Side">
              <Segmented
                value={handSide}
                options={[
                  { value: 'left', label: 'Left Hand' },
                  { value: 'right', label: 'Right Hand' },
                ]}
                onChange={(v) => setHandSide(v as HandSide)}
              />
            </Row>
            <Row label="Preset">
              <div className="grid grid-cols-4 gap-[2px] w-full">
                {(['open', 'relaxed', 'fist', 'point'] as HandPreset[]).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => studioController.applyHandPreset(char.id, handSide, preset)}
                    className="prop-field px-1 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11px] text-[#e6e8ee] capitalize cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </Row>
            <SliderRow
              label="All Curl"
              value={avgCurl}
              min={0}
              max={1}
              step={0.02}
              onCommit={() => pushHistory('Hand curl')}
              onChange={(v) => {
                updateCharacterHand(char.id, handSide, 'all', 'curl', v);
                studioController.sceneManager?.syncCharacterHand(char.id, handSide);
              }}
            />
            <SliderRow
              label="All Spread"
              value={avgSpread}
              min={-1}
              max={1}
              step={0.02}
              onCommit={() => pushHistory('Hand spread')}
              onChange={(v) => {
                updateCharacterHand(char.id, handSide, 'all', 'spread', v);
                studioController.sceneManager?.syncCharacterHand(char.id, handSide);
              }}
            />
            {FINGERS.map((f) => (
              <SliderRow
                key={f.key}
                label={`${f.label} Curl`}
                value={handState.curl[f.key]}
                min={0}
                max={1}
                step={0.02}
                onCommit={() => pushHistory(`${f.label} curl`)}
                onChange={(v) => {
                  updateCharacterHand(char.id, handSide, f.key, 'curl', v);
                  studioController.sceneManager?.syncCharacterHand(char.id, handSide, f.key);
                }}
              />
            ))}
          </>
        )}
      </Section>

      {/* 5. Reset Pose */}
      <Section id="pose_reset" title="Reset Pose" icon={<RotateCcw className="w-3.5 h-3.5" />}>
        <FilterGroup keywords="t-pose a-pose rest reset bone">
          <div className="grid grid-cols-3 gap-[2px]">
            <button
              type="button"
              onClick={() => studioController.resetPose(char.id, 'tpose')}
              className="prop-field rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] cursor-pointer"
            >
              T-Pose
            </button>
            <button
              type="button"
              onClick={() => studioController.resetPose(char.id, 'apose')}
              className="prop-field rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] cursor-pointer"
            >
              A-Pose
            </button>
            <button
              type="button"
              onClick={() => studioController.resetPose(char.id, 'rest')}
              className="prop-field rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#e6e8ee] cursor-pointer"
            >
              Rest
            </button>
          </div>
          {selection?.kind === 'bone' && (
            <button
              type="button"
              onClick={() =>
                studioController.resetSelectedBoneOrLimb(char.id, selection.boneName)
              }
              className="prop-field w-full px-2 rounded-[4px] bg-[#2b2b2e] hover:bg-[#343437] border border-[#3a3a3d] text-[11.5px] text-[#FF9500] truncate cursor-pointer"
            >
              Reset Bone ({selection.boneName})
            </button>
          )}
        </FilterGroup>
      </Section>
    </div>
  );
};
