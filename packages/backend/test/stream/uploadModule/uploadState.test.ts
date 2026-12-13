import { afterEach, describe, expect, test } from "vitest";
import {
  beginUpload,
  endUpload,
  getUploadingStreams,
  isUploading,
} from "../../../src/stream/uploadModule/uploadState";

const names: string[] = [];

afterEach(() => {
  for (const name of names.splice(0)) endUpload(name);
});

describe("uploadState", () => {
  test("UPLOAD開始から終了までを記録する", () => {
    names.push("MY_UPLOAD");

    expect(isUploading("MY_UPLOAD")).toBe(false);
    expect(beginUpload("MY_UPLOAD")).toBe(true);
    expect(isUploading("MY_UPLOAD")).toBe(true);
    expect(getUploadingStreams()).toEqual(["MY_UPLOAD"]);

    endUpload("MY_UPLOAD");
    expect(isUploading("MY_UPLOAD")).toBe(false);
  });

  test("同じストリームの二重UPLOADを拒否する", () => {
    names.push("MY_UPLOAD");

    expect(beginUpload("MY_UPLOAD")).toBe(true);
    expect(beginUpload("MY_UPLOAD")).toBe(false);
    expect(getUploadingStreams()).toEqual(["MY_UPLOAD"]);
  });

  test("別ストリームは同時に記録できる", () => {
    names.push("A", "B");

    expect(beginUpload("A")).toBe(true);
    expect(beginUpload("B")).toBe(true);
    expect(getUploadingStreams().sort()).toEqual(["A", "B"]);
  });
});
