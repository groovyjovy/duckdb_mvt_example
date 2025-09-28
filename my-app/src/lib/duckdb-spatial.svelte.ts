import * as duckdb from '@duckdb/duckdb-wasm';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';

// テーブル情報の型定義
export interface TableColumn {
    name: string;
    type: string;
    nullable: boolean;
}

export interface TableInfo {
    name: string;
    fileName: string;
    // not contains 'geom' column
    columns: TableColumn[];
    featureCount: number;
    createdAt: Date;
    color: string;
    geometryTypes: Set<string>; // MVTでサポートされるジオメトリタイプ
    geomColumn: string; // ジオメトリカラム名
}

export interface GeoFile {
    name: string;
    file: File;
    registered: boolean;
}

// カラーパレット（視認性の良い色を事前定義）
const DEFAULT_COLORS = [
    '#3b82f6', // blue
    '#ef4444', // red
    '#10b981', // emerald
    '#f59e0b', // amber
    '#8b5cf6', // violet
    '#ec4899', // pink
    '#06b6d4', // cyan
    '#84cc16', // lime
    '#f97316', // orange
    '#6366f1', // indigo
];

// 色の自動割り当て
function getNextColor(usedColors: Set<string>): string {
    // 未使用の定義済み色を探す
    for (const color of DEFAULT_COLORS) {
        if (!usedColors.has(color)) {
            return color;
        }
    }
    // すべて使用済みの場合はランダム色
    const hue = Math.floor(Math.random() * 360);
    return `hsl(${hue}, 70%, 50%)`;
}

export function useDuckDB() {
    let db: duckdb.AsyncDuckDB | null = $state(null);
    let conn: duckdb.AsyncDuckDBConnection | null = $state(null);
    let tables = $state<SvelteMap<string, TableInfo>>(new SvelteMap());
    let registeredFiles = $state<SvelteMap<string, GeoFile>>(new SvelteMap());
    
    // 状態管理
    let isInitialized = $state(false);
    let isLoading = $state(false);
    let error = $state<string | null>(null);

    // 使用済み色を管理
    const usedColors = new SvelteSet<string>();

    async function initializeDuckDB() {
        if (db) return { db, conn };
        
        isLoading = true;
        error = null;

        try {
            // CDNからWASMファイルを取得
            const JSDELIVR_BUNDLES = duckdb.getJsDelivrBundles();

            // Web Workerのセットアップ
            const bundle = await duckdb.selectBundle(JSDELIVR_BUNDLES);
            const worker_url = URL.createObjectURL(
                new Blob([`importScripts("${bundle.mainWorker!}");`], { type: 'text/javascript' })
            );

            // DuckDBインスタンスの初期化
            const worker = new Worker(worker_url);
            const logger = new duckdb.VoidLogger(); // ConsoleLoggerからVoidLoggerに変更
            db = new duckdb.AsyncDuckDB(logger, worker);
            await db.instantiate(bundle.mainModule, bundle.pthreadWorker);

            // 接続の作成
            conn = await db.connect();

            // Spatial Extensionのインストールと読み込み
            await conn.query(`INSTALL spatial`);
            await conn.query(`LOAD spatial`);
            console.log('Spatial extension loaded successfully');
            
            isInitialized = true;
            return { db, conn };
        } catch (e) {
            console.error('Failed to initialize DuckDB:', e);
            error = `初期化エラー: ${e}`;
            throw e;
        } finally {
            isLoading = false;
        }
    }

    // GeoファイルをDuckDBテーブルとして読み込む
    async function loadGeoFile(file: File, tableName?: string): Promise<TableInfo> {
        if (!db || !conn) {
            throw new Error('DuckDB is not initialized');
        }

        isLoading = true;
        error = null;

        try {
            // テーブル名の生成（指定されていない場合）
            // ダブルクォートを除去してからサニタイズ
            const sanitizedFileName = file.name.replace(/"/g, '').replace(/[^a-zA-Z0-9_]/g, '_').replace(/\.(geojson|json|gpkg|shp)$/i, '');
            const finalTableName = tableName || sanitizedFileName;

            // ファイルをDuckDBに登録
            await db.registerFileHandle(
                file.name, 
                file, 
                duckdb.DuckDBDataProtocol.BROWSER_FILEREADER, 
                true
            );

            // ファイル情報を保存
            registeredFiles.set(file.name, {
                name: file.name,
                file: file,
                registered: true
            });

            // ST_Readでテーブルを作成（EPSG:4326のまま保存）
            await conn.query(`
                CREATE OR REPLACE TABLE "${finalTableName}" AS
                SELECT * FROM ST_Read('${file.name}')
            `);

            // ジオメトリカラムを検出してR-treeインデックスを作成
            const schema = await conn.query(`DESCRIBE "${finalTableName}"`);
            const columns = schema.toArray().map(row => row.toJSON());
            let geomColumnName = 'geom';

            for (const col of columns) {
                const colType = col.column_type.toUpperCase();
                if (colType.includes('GEOMETRY') || colType.includes('POINT') ||
                    colType.includes('LINESTRING') || colType.includes('POLYGON')) {
                    geomColumnName = col.column_name;
                    break;
                }
            }

            // R-treeインデックスを作成
            try {
                await conn.query(`
                    CREATE INDEX "${finalTableName}_rtree_idx"
                    ON "${finalTableName}" USING RTREE ("${geomColumnName}")
                `);
                console.log(`Created R-tree index on ${finalTableName}.${geomColumnName}`);
            } catch (e) {
                console.warn(`Could not create R-tree index: ${e}`);
            }

            // テーブル情報を取得
            const tableInfo = await analyzeTable(finalTableName, file.name);
            
            // テーブル情報を保存
            tables.set(finalTableName, tableInfo);

            return tableInfo;
        } catch (e) {
            error = `ファイル読み込みエラー: ${e}`;
            throw e;
        } finally {
            isLoading = false;
        }
    }

    // テーブルの詳細情報を分析
    async function analyzeTable(tableName: string, fileName: string): Promise<TableInfo> {
        if (!conn) throw new Error('Connection not initialized');

        // スキーマ情報を取得
        const schemaResult = await conn.query(`DESCRIBE "${tableName}"`);
        const schema = schemaResult.toArray().map(row => row.toJSON());
        
        // ジオメトリカラムを検出
        let geomColumn = 'geom';
        for (const col of schema) {
            const colType = col.column_type.toUpperCase();
            if (colType.includes('GEOMETRY') || colType.includes('POINT') || 
                colType.includes('LINESTRING') || colType.includes('POLYGON')) {
                geomColumn = col.column_name;
                break;
            }
        }
        
        const columns: TableColumn[] = schema.map(col => ({
            name: col.column_name,
            type: col.column_type,
            nullable: col.null === 'YES'
        }));

        // ジオメトリタイプと件数を取得
        const geometryTypes = new Set<string>();

        // ST_GeometryTypeを使用してジオメトリタイプを判定
        const typeStatsResult = await conn.query(`
            SELECT 
                ST_GeometryType("${geomColumn}") as geom_type,
                COUNT(*) as count
            FROM "${tableName}"
            WHERE "${geomColumn}" IS NOT NULL
            GROUP BY ST_GeometryType("${geomColumn}")
        `);
        
        const typeStats = typeStatsResult.toArray().map(row => row.toJSON());
        let featureCount = 0;
        
        for (const stat of typeStats) {
            const geomType = stat.geom_type;
            // MVTでサポートされるタイプのみを記録（MapLibreのレイヤータイプに対応）
            if (geomType === 'POINT' || geomType === 'MULTIPOINT') {
                geometryTypes.add('Point');
            } else if (geomType === 'LINESTRING' || geomType === 'MULTILINESTRING') {
                geometryTypes.add('LineString');
            } else if (geomType === 'POLYGON' || geomType === 'MULTIPOLYGON') {
                geometryTypes.add('Polygon');
            }
            // GeometryCollectionは意図的に除外（MVTでサポートされていない）
            featureCount += Number(stat.count);
        }

        // 色を割り当て
        const color = getNextColor(usedColors);
        usedColors.add(color);

        return {
            name: tableName,
            fileName,
            columns: columns.filter(col => col.name !== geomColumn),
            featureCount,
            createdAt: new Date(),
            color,
            geometryTypes,
            geomColumn
        };
    }

    // 指定したテーブルからMVTを生成
    async function generateMVT(
        tableName: string,
        z: number, 
        x: number, 
        y: number,
    ): Promise<Uint8Array> {
        if (!conn) throw new Error('Connection not initialized');
        
        // テーブル情報を取得
        const tableInfo = tables.get(tableName);
        if (!tableInfo) {
            console.error(`Table ${tableName} not found`);
            return new Uint8Array();
        }

        try {
            // MVT生成クエリの実行
            const result = await conn.query(`
                WITH transformed_data AS (
                    SELECT 
                        ${tableInfo.columns.length > 0 ? tableInfo.columns.map(col => `"${col.name}"`).join(', ') + ',' : ''}
                        ST_Transform("${tableInfo.geomColumn}", 'EPSG:4326', 'EPSG:3857', true) as geom_3857
                    FROM "${tableName}"
                    WHERE ST_Intersects(
                        "${tableInfo.geomColumn}", 
                        ST_Transform(ST_TileEnvelope(${z}, ${x}, ${y}), 'EPSG:3857', 'EPSG:4326', true)
                    )
                    AND ST_GeometryType("${tableInfo.geomColumn}") != 'GEOMETRYCOLLECTION'
                ),
                mvt_data AS (
                    SELECT 
                        ST_AsMVTGeom(
                            geom_3857,
                            ST_Extent(ST_TileEnvelope(${z}, ${x}, ${y})),
                            4096,
                            256,
                            false
                        ) AS mvt_geom,
                        ${tableInfo.columns.length > 0 ? tableInfo.columns.map(col => `"${col.name}"`).join(', ') : '1 as dummy'}
                    FROM transformed_data
                )
                SELECT ST_AsMVT(mvt_data, '${tableName}') AS mvt
                FROM mvt_data
            `);

            const mvtData = result.toArray()[0].toJSON()?.mvt;
            if (!mvtData) {
                return new Uint8Array();
            }

            return mvtData as Uint8Array;
        } catch (error) {
            console.error(`MVT generation error for ${tableName}:`, error);
            return new Uint8Array();
        }
    }

    return {
        get db() {
            if (!db) throw new Error('DuckDB is not initialized');
            return db;
        },
        get conn() {
            if (!conn) throw new Error('DuckDB connection is not initialized');
            return conn;
        },
        get tableMap() {
            return tables;
        },
        get isInitialized() {
            return isInitialized;
        },
        get isLoading() {
            return isLoading;
        },
        get error() {
            return error;
        },
        initializeDuckDB,
        loadGeoFile,
        analyzeTable,
        generateMVT,
    };
}
