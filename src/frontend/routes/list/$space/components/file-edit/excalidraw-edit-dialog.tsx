import { getFileContent, saveFileContent } from "@/api/file/content";
import { FileType } from "@/api/file/list";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { urlJoin } from "@/lib/urlJoin";
import { cn } from "@/lib/utils";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Maximize, Minimize, Save, X } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { DIALOG_CONTENT_CLASSNAME } from "../constant";
import { FileIcon } from "../file-icon";
import type { FileEditDialogProps } from "./type";

export function ExcalidrawEditDialog(props: FileEditDialogProps) {
  const { path, isOpen, onFinish, onCancel, fileName } = props;
  const ref = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ExcalidrawImperativeAPI>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const hasSaved = useRef(false);
  const savedScene = useRef<string | null>(null);
  const saving = useRef(false);
  const { resolvedTheme } = useTheme();
  const theme = resolvedTheme === "dark" ? "dark" : "light";
  const themeRef = useRef(theme);
  const filePath = urlJoin(path, fileName);
  const serializer = useRef<ExcalidrawModule["serializeAsJSON"]>(null);

  useEffect(() => {
    themeRef.current = theme;
    editorRef.current?.updateScene({ appState: { theme } });
  }, [theme]);

  const { mutate: saveContent, isPending: isSaving } = useMutation({
    mutationFn: ({ content }: { content: string; snapshot: string }) =>
      saveFileContent(filePath, content),
    onSuccess: (_, { snapshot }) => {
      hasSaved.current = true;
      savedScene.current = snapshot;
      const editor = editorRef.current;
      setDirty(
        !!editor &&
          sceneSnapshot(
            editor.getSceneElements(),
            editor.getAppState(),
            editor.getFiles(),
          ) !== snapshot,
      );
      toast.success("保存成功");
    },
    onError: () => toast.error("保存失败"),
    onSettled: () => {
      saving.current = false;
    },
  });

  useEffect(() => {
    let active = true;
    let root: { unmount: () => void } | undefined;
    const { link, ready } = loadCss(`${CDN}/excalidraw-embed.css`);
    Promise.all([ready, loadExcalidraw(attempt), getFileContent(filePath)])
      .then(([, js, file]) => {
        if (!active || !ref.current) return;
        const initialData = file.trim() ? JSON.parse(file) : {};
        root = js.renderExcalidraw(ref.current, {
          initialData,
          excalidrawAPI: (api: ExcalidrawImperativeAPI) => {
            editorRef.current = api;
          },
          onChange: (
            elements: unknown,
            appState: ExcalidrawAppState,
            files: unknown,
          ) => {
            if (!active || appState.isLoading) return;
            if (appState.theme !== themeRef.current) {
              editorRef.current?.updateScene({
                appState: { theme: themeRef.current },
              });
            }
            const snapshot = sceneSnapshot(elements, appState, files);
            savedScene.current ??= snapshot;
            setDirty(snapshot !== savedScene.current);
            setIsLoading(false);
          },
          langCode: "zh-CN",
        });
        serializer.current = js.serializeAsJSON;
      })
      .catch(() => {
        if (!active) return;
        setLoadError(true);
        setIsLoading(false);
      });

    return () => {
      active = false;
      const mountedRoot = root;
      if (mountedRoot) queueMicrotask(() => mountedRoot.unmount());
      link.remove();
    };
  }, [filePath, attempt]);

  const handleClose = () => {
    if (saving.current) return;
    if (dirty && !window.confirm("放弃未保存的更改？")) return;
    if (hasSaved.current) onFinish();
    else onCancel();
  };

  const handleSave = () => {
    const editor = editorRef.current;
    if (!editor || !serializer.current || isLoading || saving.current) return;
    const elements = editor.getSceneElements();
    const appState = editor.getAppState();
    const files = editor.getFiles();
    saving.current = true;
    saveContent({
      content: serializer.current(elements, appState, files, "local"),
      snapshot: sceneSnapshot(elements, appState, files),
    });
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className={cn(
          DIALOG_CONTENT_CLASSNAME,
          "sm:max-w-[90vw] sm:w-[90vw] sm:h-[90vh] w-full max-w-full h-full sm:rounded-lg rounded-none flex flex-col p-0 gap-0 overflow-hidden",
          isMaximized &&
            "sm:max-w-full sm:w-full sm:h-full w-full max-w-full h-full rounded-none flex flex-col p-0 gap-0 overflow-hidden shadow-none border-none sm:rounded-none",
        )}
      >
        <DialogHeader className="p-4 border-b shrink-0 flex flex-row items-center justify-between">
          <DialogTitle className="flex items-center gap-2">
            <FileIcon fileInfo={{ name: fileName, fileType: FileType.File }} />
            {fileName}
            {dirty && <span title="有未保存的更改">●</span>}
            {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
          </DialogTitle>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              onClick={() => setIsMaximized(!isMaximized)}
            >
              {isMaximized ? <Minimize /> : <Maximize />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              aria-label="保存"
              onClick={handleSave}
              disabled={isSaving || isLoading || loadError}
            >
              <Save />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              aria-label="关闭编辑器"
              onClick={handleClose}
              disabled={isSaving}
            >
              <X />
            </Button>
          </div>
        </DialogHeader>
        {loadError && (
          <div className="flex flex-1 flex-col items-center justify-center gap-4">
            <p role="alert">无法加载绘图编辑器或文件</p>
            <Button
              onClick={() => {
                setLoadError(false);
                setIsLoading(true);
                setAttempt((previous) => previous + 1);
              }}
            >
              重试
            </Button>
          </div>
        )}
        <div
          className={cn("min-h-0 flex-1", loadError && "hidden")}
          ref={ref}
        />
      </DialogContent>
    </Dialog>
  );
}

const CDN = "https://unpkg.com/excalidraw-embed@0.18.4/dist";

let modulePromise: Promise<ExcalidrawModule> | undefined;
let moduleAttempt = 0;

function loadExcalidraw(attempt: number) {
  if (!modulePromise) {
    const url = `${CDN}/index.js?retry=${moduleAttempt + attempt}`;
    modulePromise = import(/* webpackIgnore: true */ url).catch((error) => {
      modulePromise = undefined;
      moduleAttempt += 1;
      throw error;
    });
  }
  return modulePromise;
}

function loadCss(url: string) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url;
  const ready = new Promise<void>((resolve, reject) => {
    link.onload = () => resolve();
    link.onerror = () => reject(new Error("无法加载绘图编辑器样式"));
  });
  document.head.appendChild(link);
  return { link, ready };
}

function sceneSnapshot(
  elements: unknown,
  state: ExcalidrawAppState,
  files: unknown,
) {
  return JSON.stringify([elements, state.viewBackgroundColor, files]);
}

interface ExcalidrawAppState {
  isLoading?: boolean;
  theme?: string;
  viewBackgroundColor?: string;
}

interface ExcalidrawImperativeAPI {
  getAppState: () => ExcalidrawAppState;
  getFiles: () => unknown;
  getSceneElements: () => unknown;
  updateScene: (scene: { appState: { theme: string } }) => void;
}

interface ExcalidrawModule {
  renderExcalidraw: (
    el: HTMLElement,
    options: Record<string, unknown>,
  ) => { unmount: () => void };
  serializeAsJSON: (
    elements: unknown,
    appState: unknown,
    files: unknown,
    type: "local",
  ) => string;
}
