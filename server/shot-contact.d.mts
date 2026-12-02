type Point = { x: number; y: number };
type ShotMarble = Point & { id: number; alive: boolean; lion: boolean };
type Contact = Point & { t: number };

export function firstShotContact<M extends ShotMarble, H extends Point>(
  current: ShotMarble,
  end: Point,
  marbles: readonly M[],
  goal?: H,
): (Contact & ({ kind: "marble"; target: M } | { kind: "hole"; target: H })) | undefined;
