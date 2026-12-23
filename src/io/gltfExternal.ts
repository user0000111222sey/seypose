/** Files a .gltf refers to that a single-file import cannot provide. */
export function externalGltfFiles(json: string): string[] {
  let doc: { buffers?: { uri?: string }[]; images?: { uri?: string }[] };
  try {
    doc = JSON.parse(json);
  } catch {
    return [];
  }
  return [...(doc.buffers ?? []), ...(doc.images ?? [])]
    .map((entry) => entry.uri)
    .filter((uri): uri is string => uri !== undefined && !uri.startsWith('data:'));
}
