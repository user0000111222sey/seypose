import React from 'react';

export const Fallback: React.FC<{ title: string; detail: string }> = ({ title, detail }) => (
  <div role="alert" className="fixed inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#111318] text-[#e6e8ee]">
    <h1 className="text-lg font-semibold">{title}</h1>
    <p className="max-w-md text-sm text-[#b4b8c4]">{detail}</p>
    <button
      type="button"
      onClick={() => window.location.reload()}
      className="h-8 px-4 rounded-md border border-white/15 bg-white/8 hover:bg-white/14 text-sm cursor-pointer"
    >
      Reload
    </button>
  </div>
);

/** Shows a message instead of a blank page when rendering or mounting throws. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Fallback
        title="FigureStudio stopped working"
        detail={`Reload to restore your last autosave. Details: ${this.state.error.message}`}
      />
    );
  }
}
