import { ExtrudeGeometry, Path, Shape, Vector2 } from "three";

// Millimetre coordinates. Keep the brow, keyhole, endpieces and both
// apertures in a single solid so there are no seams across the bridge.
export function tracedFront(s, lensCX, dome) {
  // Ease the sampled corners without rounding off the keyhole and studs.
  const contour = s.frontOutline.map(([x,y]) => new Vector2(x,y));
  const shape = new Shape(contour.flatMap((p,i) => {
    const next = contour[(i+1)%contour.length];
    const t = Math.min(.22, 1.15 / Math.max(.001,p.distanceTo(next)));
    return [p.clone().lerp(next,t),next.clone().lerp(p,t)];
  }));
  for (const side of [-1,1]) {
    const ring = side < 0 ? s.lensPathL : s.lensPathR;
    shape.holes.push(new Path(ring.map(([x,y]) => new Vector2(x + side*lensCX,y))));
  }
  const bevel = 0.28;
  const depth = s.rimT - 2*bevel;
  const mesh = new ExtrudeGeometry(shape, {
    depth, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 5
  });
  const a = mesh.attributes.position;
  // Transform the original normals by the inverse transpose of the bend.
  // Recomputing per-triangle normals on a non-indexed extrusion produces
  // dark triangular reflections across the brow.
  const n = mesh.attributes.normal;
  const depthAt = (x,y) => dome(Math.abs(x)-lensCX,y);
  const uv = [];
  for (let i=0; i<a.count; i++) {
    const x = a.getX(i), y = a.getY(i);
    const dx = (depthAt(x+.05,y)-depthAt(x-.05,y))/.1;
    const dy = (depthAt(x,y+.05)-depthAt(x,y-.05))/.1;
    const nz = n.getZ(i), nx = n.getX(i)+dx*nz, ny = n.getY(i)+dy*nz;
    const len = Math.hypot(nx,ny,nz) || 1;
    n.setXYZ(i,nx/len,ny/len,nz/len);
    a.setZ(i,a.getZ(i) - depth/2 - depthAt(x,y));
    uv.push(x/145+.5,y/55+.5);
  }

  const geo = {
    position: Array.from(a.array), normal: Array.from(mesh.attributes.normal.array),
    uv, vertexCount:a.count, index:Array.from({length:a.count},(_,i)=>i)
  };
  mesh.dispose();
  return geo;
}
