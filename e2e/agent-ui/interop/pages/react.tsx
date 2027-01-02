// As the README of @a2ui/react 0.17.3 shows it for a new 1.0 project: "Quick Start" and "Markdown in `Text`".
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MessageProcessor } from '@a2ui/web_core';
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1';
import { A2uiSurface, MarkdownContext } from '@a2ui/react';
import { renderMarkdown } from '@a2ui/markdown-it';
import { connect } from './agent.js';

const processor = new MessageProcessor([basicCatalog], action => page.press(action));
const page = connect({
  process: messages => processor.processMessages(messages as never),
  isLive: surfaceId => processor.model.surfacesMap.has(surfaceId),
  says: () => ({ a2ui: { a2uiRendererCapabilities: processor.getRendererCapabilities({ versions: ['1.0'] }), a2uiRendererDataModel: processor.getRendererDataModel('1.0') } }),
});

function App() {
  const [surfaces, setSurfaces] = useState(() => Array.from(processor.model.surfacesMap.values()));
  useEffect(() => {
    const sync = () => setSurfaces(Array.from(processor.model.surfacesMap.values()));
    const createdSub = processor.onSurfaceCreated(sync);
    const deletedSub = processor.onSurfaceDeleted(sync);
    Object.assign(globalThis, { interop: page });
    return () => {
      createdSub.unsubscribe();
      deletedSub.unsubscribe();
    };
  }, []);
  return <div className="a2ui-container">{surfaces.map(surface => <A2uiSurface key={surface.id} surface={surface as never} />)}</div>;
}

createRoot((document.querySelector('[data-forma-place]') ?? document.querySelector('main'))!).render(<MarkdownContext.Provider value={renderMarkdown}><App /></MarkdownContext.Provider>);
