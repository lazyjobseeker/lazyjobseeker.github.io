export const tagKey=s=>s.trim().normalize('NFKC').toLowerCase().replace(/\s+/g,'-');
export function catalogOf(groups){const map=new Map();for(const group of groups)for(const raw of group){const t=raw.trim(),k=tagKey(t);if(k&&!map.has(k))map.set(k,t)}return map}
export function uniqueTags(tags){return [...catalogOf([tags]).values()]}
export function newTag(raw,catalog){const k=tagKey(raw);if(!k||k.length>64||!/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(k))throw Error('Use 1–64 letters, numbers, dots, underscores or hyphens');if(catalog.has(k))throw Error('Select the existing tag instead');return k}
