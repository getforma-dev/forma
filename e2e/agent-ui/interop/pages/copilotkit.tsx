// @copilotkit/a2ui-renderer 1.93.2 has no README, neither in its archive nor on npm. So this is what its types ask for:
// the provider with `onAction`, and an `A2UIRenderer` for each surface. It brings its own Markdown.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { A2UIProvider, A2UIRenderer, A2UI_SCHEMA_CONTEXT_DESCRIPTION, basicCatalogV1, extractCatalogComponentSchemas, useA2UI, useA2UIError } from '@copilotkit/a2ui-renderer';
import { connect, type A2ui } from './agent.js';

let press: (action: A2ui) => void;

function Surfaces() {
  const { processMessages, getSurface } = useA2UI();
  const [ids, setIds] = useState<string[]>([]);
  const error = useA2UIError();
  const page = useRef<ReturnType<typeof connect>>(null);
  const known = useRef(new Set<string>());
  useEffect(() => {
    const live = () => [...known.current].filter(id => getSurface(id));
    page.current = connect({
      process(messages) {
        processMessages(messages as never);
        for (const { createSurface } of messages) if (createSurface) known.current.add(createSurface.surfaceId);
        setIds(live());
      },
      isLive: surfaceId => getSurface(surfaceId) !== undefined,
      says() {
        // The catalog as CopilotKit's own client describes it to an agent. The data of a surface it gives one by one.
        const context = [{ description: A2UI_SCHEMA_CONTEXT_DESCRIPTION, value: JSON.stringify(extractCatalogComponentSchemas(basicCatalogV1)) }];
        const surfaces = live().map(getSurface).filter((surface: any) => surface.sendDataModel).map((surface: any) => [surface.id, surface.dataModel.get('/')]);
        return { context, ...(surfaces.length > 0 && { a2ui: { a2uiRendererDataModel: { version: '1.0', surfaces: Object.fromEntries(surfaces) } } }) };
      },
    });
    press = page.current.press;
    Object.assign(globalThis, { interop: page.current });
  }, []);
  // It does not throw what it refuses. It keeps the last one.
  useEffect(() => { if (error) page.current?.problems.push(error); }, [error]);
  return <div>{ids.map(id => <A2UIRenderer key={id} surfaceId={id} />)}</div>;
}

createRoot((document.querySelector('[data-forma-place]') ?? document.querySelector('main'))!).render(<A2UIProvider onAction={({ userAction }: any) => press(userAction)}><Surfaces /></A2UIProvider>);
