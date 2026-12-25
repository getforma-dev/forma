// As the README of @a2ui/react 0.17.3 shows it for a new 1.0 project: "Quick Start" and "Markdown in `Text`". The messages
// come from the benchmark in place of an agent.
import { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { MessageProcessor, STRICT_VALIDATION } from '@a2ui/web_core';
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1';
import { A2uiSurface } from '@a2ui/react';
import { MarkdownContext } from '@a2ui/react'; // Markdown
import { renderMarkdown } from '@a2ui/markdown-it'; // Markdown
import type { Agent } from './agent.js';

declare const STRICT: boolean, agent: Agent;

function App() {
  const [processor] = useState(() => (STRICT ? new MessageProcessor([basicCatalog], undefined, { validationConfig: STRICT_VALIDATION }) : new MessageProcessor([basicCatalog])));
  const [surfaces, setSurfaces] = useState(() => Array.from(processor.model.surfacesMap.values()));
  useEffect(() => {
    const sync = () => setSurfaces(Array.from(processor.model.surfacesMap.values()));

    const createdSub = processor.onSurfaceCreated(sync);
    const deletedSub = processor.onSurfaceDeleted(sync);
    agent.connect(messages => processor.processMessages(messages));

    return () => {
      createdSub.unsubscribe();
      deletedSub.unsubscribe();
    };
  }, [processor]);

  return (
    <div className="a2ui-container">
      {surfaces.length === 0 && <div>Waiting for agent...</div>}
      {surfaces.map(surface => (
        <A2uiSurface key={surface.id} surface={surface} />
      ))}
    </div>
  );
}

let app = <App />;
app = <MarkdownContext.Provider value={renderMarkdown}><App /></MarkdownContext.Provider>; // Markdown
createRoot(document.querySelector('main')!).render(app);
