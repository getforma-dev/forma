/** The engine and the renderer: what a page needs to show a surface. */
export * from './engine.js';
export type { Instance, InstanceState } from './renderer/kernel.js';
export { mountSurface, renderSurfaces, type SurfaceView } from './renderer/mount.js';
export type { ComponentImplementation, MountOptions, RenderContext } from './renderer/types.js';
