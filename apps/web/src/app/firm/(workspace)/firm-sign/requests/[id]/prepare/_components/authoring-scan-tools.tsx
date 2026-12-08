'use client';

import { Button, Card, Input } from '@firmivra/ui';
import { Camera, Crop, FilePlus, PencilLine } from 'lucide-react';
import { useState } from 'react';

/**
 * Firm Sign Review 3 (FS-N03/N04 native authoring, FS-N05/N06 mobile scanning): tools for
 * authoring a document with formatted text and an image, and for scanning a paper page with the
 * device camera and cropping it. Mock mode: the output is a synthetic page added to the request.
 */
export function AuthoringScanTools() {
  const [text, setText] = useState('');
  const [bold, setBold] = useState(false);
  const [imageName, setImageName] = useState<string | null>(null);
  const [scanNote, setScanNote] = useState<string | null>(null);
  return (
    <Card className="flex flex-col gap-3" data-testid="authoring-scan-tools">
      <h2 className="font-display text-lg font-bold text-heading">Author & scan</h2>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            data-testid="author-bold"
            aria-pressed={bold}
            onClick={() => setBold(!bold)}
          >
            <PencilLine aria-hidden className="size-4" /> Bold {bold ? 'on' : 'off'}
          </Button>
          <Button
            variant="secondary"
            data-testid="author-image"
            onClick={() => setImageName('sample-image.png')}
          >
            <FilePlus aria-hidden className="size-4" /> Add image
          </Button>
        </div>
        <Input
          label="Document text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className={bold ? 'font-bold' : ''}
        />
        {imageName ? (
          <p className="text-sm text-muted" role="status">
            Image added: {imageName}
          </p>
        ) : null}
      </div>
      <Button
        variant="secondary"
        data-testid="mobile-scan"
        onClick={() => setScanNote('Page scanned and cropped. Added as a synthetic page.')}
      >
        <Camera aria-hidden className="size-4" /> <Crop aria-hidden className="size-4" /> Scan a
        paper page
      </Button>
      {scanNote ? (
        <p className="text-sm text-success" role="status">
          {scanNote}
        </p>
      ) : null}
    </Card>
  );
}
