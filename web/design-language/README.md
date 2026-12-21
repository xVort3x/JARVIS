# J.A.R.V.I.S. Modular UI Kit

A React + TypeScript starter gallery of 16 independent glassmorphism UI modules.

## Install

```bash
npm install lucide-react
```

Place `JarvisUI.tsx` and `jarvis-ui.css` in your React app, then import:

```tsx
import { JarvisModuleGallery } from './JarvisUI';

export default function App() {
  return <JarvisModuleGallery />;
}
```

## Included modules

Conversation, daily briefing, smart home, battery, device health, file search, focus timer, navigation, finance sample, intelligence feed, screen/audio controls, command palette, notifications, security scan, assistant memory, and compact widgets.

## Notes

- Interactions use local demo state. Connect callbacks to your real services for actual calendar, smart-home, navigation, finance, device, notification, and assistant operations.
- Finance figures and news are illustrative sample data only.
- The UI is responsive and includes visible keyboard focus styles and reduced-motion support.
- For a production app, move sample data into typed service modules and wire controls to your authentication and permission model.
