"use client";

/**
 * Reads a workspace file (a step's hand-off, a file the team changed) in a
 * side drawer instead of sending the person to a raw download. Markdown is
 * rendered; everything else is shown as folded monospace text.
 */

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Button, DownloadIcon, Drawer, SkeletonRows } from "@/components/ui";
import { errorText, team } from "@/lib/team/store";
import { Fold, Md } from "./bits";

type Open = (path: string, title?: string) => void;

const ReaderContext = createContext<Open>(() => {});

export function useFileReader(): Open {
  return useContext(ReaderContext);
}

function Body({ path }: { path: string }) {
  const [state, setState] = useState<{ text?: string; error?: string }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    team.api.fileText(path).then(
      (text) => live && setState({ text }),
      (e: unknown) => live && setState({ error: errorText(e) }),
    );
    return () => {
      live = false;
    };
  }, [path, attempt]);

  if (state.error !== undefined) {
    return (
      <div className="rounded-panel border border-err/30 bg-err-tint p-4 text-13">
        <div className="font-semibold text-err">This file could not be read</div>
        <p className="mt-1 text-muted">{state.error}</p>
        <p className="mt-1 font-mono text-11 text-faint">{path}</p>
        <Button
          size="sm"
          className="mt-3"
          onClick={() => {
            setState({});
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (state.text === undefined) return <SkeletonRows rows={8} />;
  if (!state.text.trim()) return <p className="text-13 text-muted">The file is empty.</p>;
  return /\.(md|markdown)$/i.test(path) ? <Md>{state.text}</Md> : <Fold text={state.text} lines={60} />;
}

export function FileReaderProvider({ children }: { children: ReactNode }) {
  const [file, setFile] = useState<{ path: string; title?: string } | null>(null);
  const open = useCallback<Open>((path, title) => setFile({ path, title }), []);
  const close = useCallback(() => setFile(null), []);
  return (
    <ReaderContext.Provider value={open}>
      {children}
      <Drawer
        open={!!file}
        onClose={close}
        width="min(44rem, 94vw)"
        title={
          file && (
            <span className="flex items-center gap-3">
              <span className="truncate">{file.title ?? file.path}</span>
              <a href={team.api.fileUrl(file.path)} download={file.path.split("/").pop()} className="inline-flex shrink-0 items-center gap-1 text-11 font-normal text-accent hover:underline">
                <DownloadIcon size={12} />
                Download
              </a>
            </span>
          )
        }
      >
        {file && (
          <>
            <p className="mb-3 font-mono text-11 text-faint">{file.path}</p>
            <Body key={file.path} path={file.path} />
          </>
        )}
      </Drawer>
    </ReaderContext.Provider>
  );
}
