import type { NextConfig } from 'next';
const config: NextConfig = {
  serverExternalPackages: ['jszip', 'linkedom', 'sanitize-html'],
  outputFileTracingExcludes: { '/*': ['.data/**/*', '**/.owner-access/**/*'] },
};
export default config;
