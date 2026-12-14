/** Images bundled by the viewer build (esbuild's file loader): the import is the URL of the copied file. */
declare module '*.jpg' {
  const url: string;
  export default url;
}
