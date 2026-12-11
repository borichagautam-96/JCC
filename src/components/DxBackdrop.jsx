import React from 'react';

// The backdrop behind the bars and the page — what makes the glass look like glass:
//   - three huge blurred blobs that drift slowly,
//   - a faint 44px engineering grid,
//   - the same grid again, brighter, revealed only inside a soft circle that follows the pointer.
//
// The blobs and grid also shift a few pixels with the pointer (parallax). All of it is
// fixed-position, pointer-events none, hidden from assistive tech and removed from print.
// utils/depthFx.js only writes --sx/--sy/--bx/--by on the wrapper (one rAF per frame); every
// visual is CSS. The wrapper is `display: contents`, so it adds no box — it only carries the
// variables down to the layers.
const DxBackdrop = () => (
    <div className="dx-backdrop" aria-hidden="true" data-on="0">
        <div className="dx-aurora"><i /><i /><i /></div>
        <div className="dx-grid" />
        <div className="dx-grid dx-grid--lit" />
    </div>
);

export default DxBackdrop;
