// Node offline test loader, not a deployed Telegram Serverless module.
const sdkUrl = new URL('./sdk.js', import.meta.url).href;
const configUrl = new URL('./config.js', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'sdk') return { url: sdkUrl, shortCircuit: true };
  if (specifier === '../lib/config.js' && context.parentURL?.endsWith('/tgcloud/handlers/message.js')) {
    return { url: configUrl, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
