// Validate without reading or logging secret values outside the checks.
export function configIssues(env){
  const issues=[];
  if(typeof env.OWNER_PASSWORD!=="string"||!env.OWNER_PASSWORD)
    issues.push("OWNER_PASSWORD_MISSING");
  else if(env.OWNER_PASSWORD.length < 16||env.OWNER_PASSWORD.length>512)
    issues.push("OWNER_PASSWORD_LENGTH");
  if(typeof env.AUTH_KEY!=="string"||!env.AUTH_KEY)
    issues.push("AUTH_KEY_MISSING");
  else if(!/^[0-9a-f]{64}$/.test(env.AUTH_KEY))
    issues.push("AUTH_KEY_FORMAT");
  if(!env.ADMIN_HOST)issues.push("ADMIN_HOST_MISSING");
  if(!env.SHARE_HOST)issues.push("SHARE_HOST_MISSING");
  if(env.ADMIN_HOST&&env.ADMIN_HOST===env.SHARE_HOST)issues.push("HOST_CONFLICT");
  if(!env.ASSETS)issues.push("ASSETS_MISSING");
  if(!env.SHARES)issues.push("SHARES_MISSING");
  if(!env.LOGIN_LIMITER)issues.push("LOGIN_LIMITER_MISSING");
  return issues;
}
