import { redis } from "./client";

type OnChange = () => void;

export function makeDeepProxy<T extends object>(obj: T, onChange: OnChange): T {
  return new Proxy(obj, {
    get(target, prop, receiver) {
      const val = Reflect.get(target, prop, receiver);
      if (val !== null && typeof val === "object") {
        return makeDeepProxy(val as object, onChange) as any;
      }
      if (typeof val === "function") {
        return function (this: any, ...args: any[]) {
          const result = (val as Function).apply(target, args);
          onChange();
          return result;
        };
      }
      return val;
    },
    set(target, prop, value) {
      Reflect.set(target, prop, value);
      onChange();
      return true;
    },
    deleteProperty(target, prop) {
      Reflect.deleteProperty(target, prop);
      onChange();
      return true;
    },
  });
}

export function debounce(fn: () => void, ms: number): () => void {
  let t: ReturnType<typeof setTimeout> | null = null;
  return () => {
    if (t !== null) clearTimeout(t);
    t = setTimeout(() => {
      t = null;
      fn();
    }, ms);
  };
}

function deepMerge(target: any, source: any): void {
  for (const key of Object.keys(source)) {
    if (
      source[key] !== null &&
      typeof source[key] === "object" &&
      !Array.isArray(source[key]) &&
      key in target &&
      target[key] !== null &&
      typeof target[key] === "object" &&
      !Array.isArray(target[key])
    ) {
      deepMerge(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
}

const loaders: Array<() => Promise<void>> = [];

type PersistedEntry = {
  key: string;
  base: Record<string, any>;
  initial: unknown;
};

// createPersistedState で作られた state と、その生成時点の初期値。
// resetAllStates が初期値へ戻すために保持する。
const persistedStates: PersistedEntry[] = [];

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const isPlainObject = (value: unknown): value is Record<string, any> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// target を defaults の内容へ「その場で」戻す。外部が保持している参照
// (cmdState.GAIN など) を壊さないよう、オブジェクトは再帰的に、
// 配列は中身を置き換える。defaults に無いキーは削除する。
function restoreInPlace(target: any, defaults: any): void {
  if (Array.isArray(target) && Array.isArray(defaults)) {
    target.length = 0;
    target.push(...clone(defaults));
    return;
  }
  if (!isPlainObject(target) || !isPlainObject(defaults)) return;

  for (const key of Object.keys(target)) {
    if (!(key in defaults)) delete target[key];
  }
  for (const key of Object.keys(defaults)) {
    const value = defaults[key];
    const current = target[key];
    if (
      (Array.isArray(value) && Array.isArray(current)) ||
      (isPlainObject(value) && isPlainObject(current))
    ) {
      restoreInPlace(current, value);
    } else {
      target[key] = clone(value);
    }
  }
}

export function createPersistedState<T extends object>(
  key: string,
  base: T,
  debounceMs = 100
): T {
  const save = debounce(() => {
    redis
      .set(`state:${key}`, JSON.stringify(base))
      .catch((e) => console.error(`Redis save error for state:${key}:`, e));
  }, debounceMs);

  persistedStates.push({
    key,
    base: base as Record<string, any>,
    initial: clone(base),
  });

  const load = async (): Promise<void> => {
    try {
      const raw = await redis.get(`state:${key}`);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (Array.isArray(base) && Array.isArray(saved)) {
        (base as any[]).length = 0;
        (base as any[]).push(...saved);
      } else {
        deepMerge(base, saved);
      }
    } catch (e) {
      console.error(`Redis load error for state:${key}:`, e);
    }
  };

  loaders.push(load);
  return makeDeepProxy(base, save);
}

export async function loadAllStates(): Promise<void> {
  await Promise.all(loaders.map((load) => load()));
}

/**
 * createPersistedState で Redis (state:*) に永続化している全 state を
 * 生成時の初期値へ戻し、Redis 側も初期値で上書きする。
 *
 * base を直接書き換えるため Proxy の debounce 保存とは競合しない
 * (遅延保存が走っても同じ base = 初期値が保存される)。
 * 戻り値は初期化した state キーの配列。
 */
export async function resetAllStates(): Promise<string[]> {
  const keys: string[] = [];
  for (const { key, base, initial } of persistedStates) {
    restoreInPlace(base, initial);
    keys.push(key);
    try {
      await redis.set(`state:${key}`, JSON.stringify(base));
    } catch (e) {
      console.error(`Redis save error for state:${key}:`, e);
    }
  }
  return keys;
}
