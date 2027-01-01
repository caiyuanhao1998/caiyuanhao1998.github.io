// Build a second index buffer off the main thread. Both levels share the original
// vertices, colors and UVs. Paused views always use the original triangle list.
import {MeshoptSimplifier} from '../vendor/meshopt_simplifier.js';

self.onmessage = async ({data: {id, vertices, indices}}) => {
  await MeshoptSimplifier.ready;
  const source = indices instanceof Uint32Array ? indices : new Uint32Array(indices);
  const [motion] = MeshoptSimplifier.simplify(source, vertices, 3, 6000 * 3, .004);
  self.postMessage({id, motion}, [motion.buffer]);
};
