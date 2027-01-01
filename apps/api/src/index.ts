import { OAuthProvider, type OAuthResourceContext } from '@cloudflare/workers-oauth-provider';
import { createAuraService } from './domain/index.ts';
import { handleMcp } from './mcp/index.ts';
import { allowedMcpOrigin, validOrigin, trustedHost, defaultRouter, error, type Env } from './router.ts';

export default { async fetch(req:Request, env:Env, ctx:ExecutionContext):Promise<Response> {
  const p=new URL(req.url).pathname;
  const origin=validOrigin(env);
  const oauthRoute=p==='/mcp'||p.startsWith('/mcp/')||p==='/authorize'||p.startsWith('/oauth/')||p.startsWith('/.well-known/oauth-');
  if(!oauthRoute)return defaultRouter(req,env);
  if(!origin||!trustedHost(req,env)||!env.OAUTH_KV)return error('AUTH_UNAVAILABLE','Authentication is not configured.',503);
  if((p==='/mcp'||p.startsWith('/mcp/'))&&!allowedMcpOrigin(req,env))return error('FORBIDDEN','Origin not authorized.',403);
  try {
    const provider=new OAuthProvider<Env>({
      apiRoute:'/mcp', authorizeEndpoint:'/authorize',tokenEndpoint:'/oauth/token',clientRegistrationEndpoint:'/oauth/register',
      scopesSupported:['aura:read','aura:write'],requiredScopes:['aura:read'],
      resourceMetadata:{resource:`${origin}/mcp`,authorization_servers:[origin]},
      accessTokenTTL:3600, clientIdMetadataDocumentEnabled:false,
      defaultHandler:{fetch:defaultRouter},
      apiHandler:{async fetch(request,env,context){
        if(new URL(request.url).pathname!=='/mcp'||!allowedMcpOrigin(request,env))return error('FORBIDDEN','Invalid resource or origin.',403);
        const c=context as OAuthResourceContext<{userId:string}>;const userId=c.props?.userId;
        if(!userId||!/^tg:[1-9][0-9]{0,15}$/.test(userId)||c.auth?.audience!==`${origin}/mcp`||c.auth.userId!==userId.replace(':','_'))return error('UNAUTHORIZED','Invalid identity.',401);
        const scopes=c.auth.scope.filter(s=>s==='aura:read'||s==='aura:write');
        if(!scopes.includes('aura:read'))return error('FORBIDDEN','Read permission required.',403);
        return handleMcp(request,createAuraService(env.DB,userId),scopes);
      }},
    });
    return await provider.fetch(req,env,ctx);
  } catch {return error('UNAVAILABLE','Service temporarily unavailable.',503);}
}} satisfies ExportedHandler<Env>;
