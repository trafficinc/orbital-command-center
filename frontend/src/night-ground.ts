export const DEFAULT_NIGHT_GROUND_CLARITY = 0.5;

export function nightGroundClarity(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value)) : DEFAULT_NIGHT_GROUND_CLARITY;
}

export function nightGroundParameters(value: unknown) {
  const clarity = nightGroundClarity(value);
  return { clarity, ambient: 0.015 + clarity * 0.2, gamma: 1 - clarity * 0.3, relief: clarity * 1.2 };
}

export const NIGHT_GROUND_GLSL = `
  uniform float nightGroundAmbient;
  uniform float nightGroundGamma;
  uniform float nightGroundRelief;
  vec3 nightGround(vec3 day, vec3 normal, vec3 terrain, vec3 tangent, vec3 north, float facing) {
    vec3 lifted=pow(max(day,vec3(0.0)),vec3(nightGroundGamma))*nightGroundAmbient;
    vec3 inspectionDirection=normalize(tangent*0.6+north*0.8);
    float terrainContrast=clamp(1.0+dot(terrain-normal,inspectionDirection)*nightGroundRelief,0.8,1.2);
    float deepNight=1.0-smoothstep(-0.45,-0.15,facing);
    return mix(day*0.085,lifted*terrainContrast,deepNight);
  }
`;
