import { describe, expect, it } from 'vitest';
import { Bag, PIECES, rotateCCW, rotateCW } from '../src/pieces';

describe('rotation', () => {
  it('rotates T clockwise', () => {
    expect(rotateCW(PIECES[2].matrix)).toEqual([[0, 1, 0], [0, 1, 1], [0, 1, 0]]);
  });

  it('four rotations return to the start, CW and CCW are inverses', () => {
    for (const { matrix } of PIECES) {
      let m = matrix;
      for (let i = 0; i < 4; i++) m = rotateCW(m);
      expect(m).toEqual(matrix);
      expect(rotateCCW(rotateCW(matrix))).toEqual(matrix);
    }
  });
});

describe('Bag', () => {
  it('yields each piece exactly once per 7 draws', () => {
    const bag = new Bag();
    for (let round = 0; round < 10; round++) {
      const draws = Array.from({ length: 7 }, () => bag.next());
      expect([...draws].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    }
  });
});
