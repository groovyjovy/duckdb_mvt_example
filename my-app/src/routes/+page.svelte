<script lang="ts">
	import { onMount } from 'svelte';
	import { useDuckDB } from '$lib/duckdb-spatial.svelte';
	import {
		MapLibre,
		NavigationControl,
		ScaleControl,
		VectorTileSource,
		CircleLayer,
		LineLayer,
		FillLayer,
		Protocol
	} from 'svelte-maplibre-gl';
	import type { AddProtocolAction, Map } from 'maplibre-gl';

	const duckdb = useDuckDB();

	let fileInput = $state<HTMLInputElement>();
	let selectedFile = $state<File | null>(null);
	let map = $state<Map | undefined>();
	let isDragging = $state(false);
	let layerVisibility = $state<Record<string, boolean>>({});

	// 地図設定（東京中心）
	const mapCenter = { lng: 139.75, lat: 35.68 };
	const mapZoom = 11;

	// DuckDBプロトコルハンドラー
	const duckdbLoadFn: AddProtocolAction = async (params) => {
		try {
			// URLからタイル座標とレイヤー名を抽出
			// duckdb://layer_name/{z}/{x}/{y} の形式を想定
			const urlParts = params.url.replace('duckdb://', '').split('/');
			if (urlParts.length !== 4) {
				throw new Error('Invalid URL format');
			}
			const [layer, z, x, y] = urlParts;
			const pbf = await duckdb.generateMVT(
				layer,
				parseInt(z, 10),
				parseInt(x, 10),
				parseInt(y, 10)
			);

			return { data: pbf };
		} catch (error) {
			console.error('MVT generation error:', error);
			return { data: new Uint8Array() };
		}
	};


	// DuckDB初期化
	onMount(async () => {
		try {
			await duckdb.initializeDuckDB();
			console.log('DuckDB spatial data initialized');
		} catch (e) {
			console.error('Failed to initialize DuckDB:', e);
		}
	});

	// ファイル選択時の処理
	function handleFileSelect() {
		selectedFile = fileInput?.files?.[0] || null;
	}

	// ドラッグ&ドロップハンドラー
	function handleDragOver(e: DragEvent) {
		e.preventDefault();
		isDragging = true;
	}

	function handleDragLeave(e: DragEvent) {
		e.preventDefault();
		isDragging = false;
	}

	async function handleDrop(e: DragEvent) {
		e.preventDefault();
		isDragging = false;

		const files = e.dataTransfer?.files;
		if (files && files.length > 0) {
			for (const file of files) {
				try {
					const tableInfo = await duckdb.loadGeoFile(file);
					console.log('Table loaded successfully:', tableInfo);
					layerVisibility[tableInfo.name] = true;
				} catch (error) {
					console.error('File loading error:', error);
				}
			}
		}
	}

	// レイヤー表示切替
	function toggleLayerVisibility(tableName: string) {
		layerVisibility[tableName] = !layerVisibility[tableName];
	}

	// ファイル選択から読み込む関数
	async function loadGeoJSONFromFile() {
		if (!selectedFile) {
			console.error('No file selected');
			return;
		}

		try {
			// 新しいloadGeoFile関数を使用
			const tableInfo = await duckdb.loadGeoFile(selectedFile);
			console.log('Table loaded successfully:', tableInfo);

			// レイヤー表示状態を初期化（デフォルトで表示）
			layerVisibility[tableInfo.name] = true;

			// ファイルインプットをリセット
			if (fileInput) fileInput.value = '';
			selectedFile = null;

		} catch (error) {
			console.error('File loading error:', error);
		}
	}
</script>

<div class="h-screen flex">
	<!-- サイドバー -->
	<div class="w-96 bg-white shadow-lg z-10 overflow-y-auto">
		<div class="p-6 space-y-4">
			<h1 class="text-2xl font-bold">GeoJSON Viewer</h1>
			
			<!-- ファイル選択セクション -->
			<div class="p-4 bg-gray-50 rounded-lg">
				<h2 class="text-lg font-semibold mb-3">ファイルを読み込む</h2>
				<div class="space-y-3">
					<!-- ドラッグ&ドロップエリア -->
					<div
						ondragover={handleDragOver}
						ondragleave={handleDragLeave}
						ondrop={handleDrop}
						role="region"
						aria-label="ファイルドロップエリア"
						class="p-8 border-2 border-dashed rounded-lg transition-colors {isDragging ? 'border-blue-500 bg-blue-50' : 'border-gray-300'}"
					>
						<div class="text-center">
							<svg class="mx-auto h-12 w-12 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
								<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
							</svg>
							<p class="mt-2 text-sm text-gray-600">
								ファイルをドラッグ&ドロップまたは
							</p>
						</div>
					</div>
					
					<input 
						type="file" 
						accept=".geojson,.json,.gpkg,.fgb,.kml,.gml,.sqlite,.xml"
						bind:this={fileInput}
						onchange={handleFileSelect}
						disabled={duckdb.isLoading}
						class="w-full file:mr-4 file:py-2 file:px-4 file:rounded file:border-0 file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 disabled:opacity-50"
					/>
					<button 
						onclick={loadGeoJSONFromFile}
						disabled={duckdb.isLoading || !selectedFile}
						class="w-full px-4 py-2 bg-indigo-500 text-white rounded hover:bg-indigo-600 disabled:bg-gray-400 transition-colors"
					>
						{duckdb.isLoading ? '読み込み中...' : 'ファイルを読み込む'}
					</button>
				</div>
				{#if duckdb.error}
					<p class="text-sm text-red-600 mt-2">{duckdb.error}</p>
				{/if}
			</div>
			
			<!-- テーブル一覧セクション -->
			{#if duckdb.tableMap.size > 0}
				<div class="p-4 bg-gray-50 rounded-lg mt-4">
					<h2 class="text-lg font-semibold mb-3">読み込まれたデータ</h2>
					<div class="space-y-2">
						{#each [...duckdb.tableMap.entries()] as [tableName, tableInfo]}
							<div class="p-3 bg-white rounded border transition-all" 
								style="border-color: {tableInfo.color}; {!layerVisibility[tableName] ? 'opacity: 0.5' : ''}">
								<div class="flex items-center justify-between">
									<div class="flex-1 min-w-0">
										<p class="font-medium flex items-center gap-2">
											<span class="w-4 h-4 rounded-full flex-shrink-0" style="background-color: {tableInfo.color}"></span>
											<span class="truncate" title={tableName}>
												{tableName.length > 30 ? tableName.slice(0, 27) + '...' : tableName}
											</span>
										</p>
										<p class="text-sm text-gray-600">
											{tableInfo.featureCount.toLocaleString()} features
										</p>
										<p class="text-xs text-gray-500">
											{[...tableInfo.geometryTypes].join(', ')}
										</p>
									</div>
									<button 
										onclick={() => toggleLayerVisibility(tableName)}
										class="p-2 hover:bg-gray-100 rounded transition-colors"
										title={layerVisibility[tableName] ? '非表示にする' : '表示する'}
									>
										<svg class="w-5 h-5 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
											{#if layerVisibility[tableName]}
												<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
												<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
											{:else}
												<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
											{/if}
										</svg>
									</button>
								</div>
							</div>
						{/each}
					</div>
				</div>
			{/if}
		</div>
	</div>
	
	<!-- 地図本体 -->
	<div class="flex-1">
		<!-- プロトコルハンドラーの登録 -->
		<Protocol scheme="duckdb" loadFn={duckdbLoadFn} />
		
		<MapLibre
			bind:map
			center={mapCenter}
			zoom={mapZoom}
			style="https://basemaps.cartocdn.com/gl/positron-gl-style/style.json"
			class="w-full h-full"
			onload={() => {
				console.log('Map loaded');
				setTimeout(() => {
					if (map) {
						const style = map.getStyle();
						console.log('Map sources:', Object.keys(style?.sources || {}));
						console.log('Map layers:', style?.layers?.filter(l => l.id.startsWith('layer-')));
					}
				}, 2000);
			}}
		>
			<NavigationControl position="top-right" />
			<ScaleControl />
			
			<!-- 動的レイヤーの生成 -->
			{#each [...duckdb.tableMap.entries()] as [tableName, tableInfo]}
				<VectorTileSource
					id={`source-${tableName}`}
					tiles={[`duckdb://${tableName}/{z}/{x}/{y}`]}
					maxzoom={18}
					minzoom={5}
				>
					<!-- ポイントレイヤー（Pointジオメトリが含まれる場合のみ） -->
					{#if tableInfo.geometryTypes.has('Point')}
						<CircleLayer
							id={`layer-point-${tableName}`}
							sourceLayer={tableName}
							filter={['==', '$type', 'Point']}
							layout={{
								'visibility': layerVisibility[tableName] ? 'visible' : 'none'
							}}
							paint={{
								'circle-radius': 8,
								'circle-color': tableInfo.color,
								'circle-stroke-width': 2,
								'circle-stroke-color': '#ffffff'
							}}
						/>
					{/if}
					
					<!-- ラインレイヤー（LineStringジオメトリが含まれる場合のみ） -->
					{#if tableInfo.geometryTypes.has('LineString')}
						<LineLayer
							id={`layer-line-${tableName}`}
							sourceLayer={tableName}
							filter={['==', '$type', 'LineString']}
							layout={{
								'visibility': layerVisibility[tableName] ? 'visible' : 'none'
							}}
							paint={{
								'line-color': tableInfo.color,
								'line-width': 3
							}}
						/>
					{/if}
					
					<!-- ポリゴンレイヤー（Polygonジオメトリが含まれる場合のみ） -->
					{#if tableInfo.geometryTypes.has('Polygon')}
						<FillLayer
							id={`layer-fill-${tableName}`}
							sourceLayer={tableName}
							filter={['==', '$type', 'Polygon']}
							layout={{
								'visibility': layerVisibility[tableName] ? 'visible' : 'none'
							}}
							paint={{
								'fill-color': tableInfo.color,
								'fill-opacity': 0.3,
								'fill-outline-color': tableInfo.color
							}}
						/>
					{/if}
				</VectorTileSource>
			{/each}
		</MapLibre>
	</div>
</div>
