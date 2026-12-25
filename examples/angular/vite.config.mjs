import linker from '@angular/compiler-cli/linker/babel';
import { transformAsync } from '@babel/core';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  define: { ngDevMode: command !== 'build', ngJitMode: false },
  optimizeDeps: { exclude: ['@angular/core', '@angular/common', '@angular/platform-browser'] },
  plugins: [
    {
      name: 'angular-linker',
      async transform(code, filename) {
        if (!filename.includes('/@angular/') || !code.includes('ɵɵngDeclare')) return;
        // Angular ships partially compiled libraries. Link them before bundling.
        const result = await transformAsync(code, {
          filename,
          babelrc: false,
          configFile: false,
          plugins: [linker],
        });
        if (!result?.code) throw new Error(`Angular linking failed for ${filename}`);
        return result.code;
      },
    },
  ],
}));
