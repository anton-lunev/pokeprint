import type { Ref } from 'react';
import { faceModel, pathOf, renderFace, restPose, type FaceFrame, type FaceNode } from './mascotFace';
import { headLean, MASCOT_TURN, type MascotExpression } from './mascotMotion';
import { TRACED } from './mascotPaths';

/**
 * The mascots' artwork: four heads, all facing straight out of the screen, measured from front-on
 * frames of the TV series (see mascotPaths.ts), so shapes, eyes and line work are the characters'
 * own. Every head is about 61 units wide on the 100-unit canvas, so the faces are one size whichever
 * mascot is showing; ears and Bulbasaur's bulb take the room above, and Charmander, who has neither,
 * sits in the middle.
 *
 * A head is its outline and flat colours, which stay put, and its face: eyes, nose, mouth, cheeks
 * and markings. The face is treated as painted on a ball that fills the head. To look at the cursor
 * the ball turns (left-right and up-down) and every point of the face is carried round with it, so
 * what is near the middle travels far, what is near the edge barely moves and narrows, and what
 * goes past the edge is hidden by the outline. That is a head turning, starting from the same
 * neutral pose for every mascot. How far each one turns is in mascotMotion.ts; what its face is made
 * of, and how its eyes and mouth move within it, is in mascotFace.ts.
 */

export type MascotCharacter = 'pikachu' | 'charmander' | 'bulbasaur' | 'eevee';

/** One flat-coloured shape: closed contours, each a run of "x y" points in tenths of a unit. */
export interface TracedShape {
  fill: string;
  contours: string[];
}

/** One part of the face, and the box it fills (x0, y0, x1, y1). */
export interface TracedFeature {
  role: 'eyeL' | 'eyeR' | 'mouth' | 'nose' | 'cheekL' | 'cheekR' | 'spots';
  box: number[];
  shapes: TracedShape[];
}

export interface TracedHead {
  /** The colour of every line. */
  ink: string;
  /** The whole silhouette, a line's width larger than the head: painted first, it is the outline. */
  outline: string[];
  /** The inside of the head: the face is clipped to it. */
  clip: string[];
  /** The head's colours and fixed lines, back to front. */
  skin: TracedShape[];
  features: TracedFeature[];
}

interface MascotArt {
  name: string;
  tagline: string;
  /** The ball the face is painted on: centre x and y, and its radii across and down, in units. */
  ball: readonly [number, number, number, number];
}

/** The mascots, in the order a click steps through them. */
export const MASCOT_ORDER: MascotCharacter[] = ['pikachu', 'charmander', 'bulbasaur', 'eevee'];

export const MASCOT_ART: Record<MascotCharacter, MascotArt> = {
  pikachu: { name: 'Pikachu', tagline: 'Ready to spark your prints', ball: MASCOT_TURN.pikachu.ball },
  charmander: { name: 'Charmander', tagline: 'Keeps the printer warm', ball: MASCOT_TURN.charmander.ball },
  bulbasaur: { name: 'Bulbasaur', tagline: 'Grows your deck, card by card', ball: MASCOT_TURN.bulbasaur.ball },
  eevee: { name: 'Eevee', tagline: 'Adapts to any deck style', ball: MASCOT_TURN.eevee.ball },
};

/** The parts of a head that never move: its outline and flat colours. */
const HEADS = Object.fromEntries(
  MASCOT_ORDER.map((character) => {
    const head = TRACED[character];
    return [
      character,
      {
        ink: head.ink,
        outline: pathOf(head.outline),
        skin: head.skin.map(({ fill, contours }) => ({ fill, d: pathOf(contours) })),
      },
    ];
  })
) as Record<MascotCharacter, { ink: string; outline: string; skin: { fill: string; d: string }[] }>;

/** The face's pieces, each given its outline or opacity from the frame. */
function faceNodes(nodes: FaceNode[], frame: FaceFrame, clipId: string) {
  return nodes.map((node, index) => {
    switch (node.kind) {
      case 'path':
        return (
          <path
            key={index}
            d={frame.paths[node.path]}
            fill={node.paint.fill}
            fillRule={node.paint.rule ?? 'evenodd'}
            stroke={node.paint.stroke}
            strokeWidth={node.paint.width}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      case 'clip':
        return (
          <clipPath key={index} id={`${clipId}-${node.key}`}>
            <path d={frame.paths[node.path]} />
          </clipPath>
        );
      case 'group':
        return (
          <g
            key={index}
            data-fade={node.fade === undefined ? undefined : ''}
            opacity={node.fade === undefined ? undefined : frame.fades[node.fade]}
            clipPath={node.clip ? `url(#${clipId}-${node.clip})` : undefined}
          >
            {faceNodes(node.children, frame, clipId)}
          </g>
        );
    }
  });
}

interface MascotHeadProps {
  character: MascotCharacter;
  /**
   * The expression to draw. The live mascot leaves this alone and changes expression through its
   * rig, which blends from one to the next.
   */
  expression?: MascotExpression;
  /** Eyes closed in a smile, mouth open: the same as the `happy` expression. */
  happy?: boolean;
  /** The right eye winks: the same as the `flip` expression. */
  wink?: boolean;
  /** A fixed direction to look in; the live mascot is moved through `svgRef` by its rig instead. */
  look?: { x: number; y: number };
  /** Names this head's clip paths: unique among the mascots on the page. */
  clipId: string;
  svgRef?: Ref<SVGSVGElement>;
  className?: string;
}

/** One mascot's head, on a 100×100 canvas (ears may reach past it). */
export function MascotHead({
  character,
  expression,
  happy = false,
  wink = false,
  look,
  clipId,
  svgRef,
  className,
}: MascotHeadProps) {
  const head = HEADS[character];
  const model = faceModel(character);
  let shown: MascotExpression = 'idle';
  if (expression != null) shown = expression;
  else if (happy) shown = 'happy';
  else if (wink) shown = 'flip';
  const frame = renderFace(
    character,
    restPose(character, shown),
    look && { head: [look.x, look.y], gaze: [look.x, look.y], blink: 0 }
  );
  return (
    <svg
      ref={svgRef}
      viewBox="0 0 100 100"
      className={className}
      // It leans from the neck.
      style={{
        overflow: 'visible',
        transformOrigin: '50% 88%',
        transform: look && headLean(MASCOT_TURN[character], look.x, look.y),
      }}
    >
      <defs>
        <clipPath id={clipId}>
          <path d={model.clip} />
        </clipPath>
      </defs>
      <path d={head.outline} fill={head.ink} />
      {head.skin.map((shape, index) => (
        <path key={index} d={shape.d} fill={shape.fill} fillRule="evenodd" />
      ))}
      <g clipPath={`url(#${clipId})`}>
        {/* Another character is another set of pieces; a change of mood or gaze only moves them. */}
        <g key={character} data-face="">
          {faceNodes(model.nodes, frame, clipId)}
        </g>
      </g>
    </svg>
  );
}
