// Chromium flags for WebGL, shared by the bake (render.mjs) and the viewer's browser test.
// Software GL (SwiftShader) is the default of every render here: slower, but the same bytes on any machine with the same
// Chromium. GPU trades that for speed.
export const SOFTWARE_GL = ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
export const GPU_GL = ['--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
