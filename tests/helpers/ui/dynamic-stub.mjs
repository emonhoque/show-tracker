/** next/dynamic for the jsdom suites: the loader runs when the component first renders, and `loading` shows until it resolves (as in the bundler). */
export const dynamicStub = (reactUrl) => `import { createElement, useEffect, useState } from ${reactUrl}
    export default function dynamic(loader, options = {}) {
      return function Dynamic(props) {
        const [Loaded, setLoaded] = useState(null)
        useEffect(() => { let live = true; loader().then((module) => { if (live) setLoaded(() => module.default ?? module) }); return () => { live = false } }, [])
        return Loaded ? createElement(Loaded, props) : options.loading ? options.loading() : null
      }
    }`
