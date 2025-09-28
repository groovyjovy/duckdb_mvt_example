import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// GitHub Pagesにデプロイする場合は、リポジトリ名に応じて設定
// 例: https://username.github.io/duckdb-wasm-viewer/ の場合
// const base = '/duckdb-wasm-viewer';
const base = process.env.BASE_PATH || '/duckdb_mvt';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	// Consult https://svelte.dev/docs/kit/integrations
	// for more information about preprocessors
	preprocess: vitePreprocess(),

	kit: {
		// adapter-static for SPA build
		adapter: adapter({
			// default options are suitable for SPAs
			fallback: 'index.html',
			pages: 'build',
			assets: 'build',
			precompress: false
		}),
		// GitHub Pages用のパス設定
		paths: {
			base
		}
	}
};

export default config;
