import { ExtrudeGeometry, Path, Shape, Vector2 } from "three";

// Millimetre coordinates. Keep the brow, keyhole, endpieces and both
// apertures in a single solid so there are no seams across the bridge.
export function tracedFront(s, lensCX, dome) {
  const shape = new Shape(s.frontOutline.map(([x,y]) => new Vector2(x,y)));
  for (const side of [-1,1]) {
    const ring = side < 0 ? s.lensPathL : s.lensPathR;
    shape.holes.push(new Path(ring.map(([x,y]) => new Vector2(x + side*lensCX,y))));
  }
  const bevel = 0.28;
  const depth = s.rimT - 2*bevel;
  const mesh = new ExtrudeGeometry(shape, {
    depth, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3
  });
  const a = mesh.attributes.position;
  const uv = [];
  for (let i=0; i<a.count; i++) {
    const x = a.getX(i), y = a.getY(i);
    a.setZ(i,a.getZ(i) - depth/2 - dome(Math.abs(x)-lensCX,y));
    uv.push(x/145+.5,y/55+.5);
  }
  mesh.computeVertexNormals();
  const geo = {
    position: Array.from(a.array), normal: Array.from(mesh.attributes.normal.array),
    uv, vertexCount:a.count, index:Array.from({length:a.count},(_,i)=>i)
  };
  mesh.dispose();
  return geo;
}
