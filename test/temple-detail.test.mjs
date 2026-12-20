import test from "node:test";
import assert from "node:assert/strict";
import { sweep, roundedRectProfile } from "../src/frame/sweep.js";
import { buildFrame } from "../src/frame/geometry.js";
import { CATALOG } from "../src/frame/retail.js";

test("temple section stays upright through a flat tangent and a reversal", () => {
  const section = roundedRectProfile(3,9,.8,4);
  const path = [0,.15,.2,.15,0].map((x,i) => ({x,y:0,z:-10*i}));
  const mesh = sweep(path,section,{closed:false,temple:true});
  for (let i=0; i<path.length; i++) {
    const ys = section.map((_,j)=>mesh.position[3*(i*section.length+j)+1]);
    assert.ok(Math.abs(Math.max(...ys)-Math.min(...ys)-9)<.001);
  }
  const [a,b,c] = mesh.index.slice(0,3).map(i=>mesh.position.slice(3*i,3*i+3));
  const [x,y,z] = b.map((v,i)=>v-a[i]);
  const [u,v,w] = c.map((val,i)=>val-a[i]);
  const [nx,ny,nz] = mesh.normal;
  assert.ok(nx*(y*w-z*v)+ny*(z*u-x*w)+nz*(x*v-y*u)>0);
});

test("both temple ends meet the shaft and finish in a rounded taper", () => {
  for (const product of CATALOG) {
    const {parts} = buildFrame(product.spec);
    for (const suffix of ["L","R"]) {
      const arm = parts.find(p=>p.name==="temple"+suffix);
      const tip = parts.find(p=>p.name==="tip"+suffix);
      assert.deepEqual(arm.path.at(-1),tip.path[0]);
      const {geo,path} = tip;
      const count = (geo.vertexCount-2)/path.length;
      const height = i => {
        const ys = Array.from({length:count},(_,j)=>geo.position[3*(i*count+j)+1]);
        return Math.max(...ys)-Math.min(...ys);
      };
      assert.ok(height(path.length-1) < height(Math.floor(path.length*.75))*.15,product.id);
    }
  }
});
