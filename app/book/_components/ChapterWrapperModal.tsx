import { useMemo, useState } from 'react';
import _constant from '@/utils/_constant';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { Textarea } from '@/components/Textarea';
import { Chapter, Template, StorySegment } from '@/types';
import _util from '@/utils/_util';
import Modal from '@/components/Modal';
import { useAlert } from '@/components/AlertBox';
import _promptUtil from '@/utils/_promptUtil';
import { BookUIModel } from '@/types/extendedTypes';
import { streamAiRequest, AiStreamError } from '@/lib/aiStreamClient';
import { formatErrorDetail } from '@/lib/errorClient';

export default function ChapterWrapperModal(props: {
  template: Template;
  book: BookUIModel;
  segments: StorySegment[];
  onClose: () => void;
  onSave: (segmentIds: string[], newChapter: Chapter) => Promise<boolean>;
}) {
  const { template, book, segments } = props;
  const chapterContent = useMemo(() => segments
    .filter(s => s.role === 'assistant')
    .map(s => s.content)
    .join(_constant.newLine2), [segments]);
  const [values, setValues] = useState({
    chapterName: '',
    summary: '',
    summaryLoading: false,
  });

  const { showAlert } = useAlert();

  async function handleGenerateSummary() {
    setValues(prev => ({
      ...prev,
      summaryLoading: true,
      summary: '',
    }));

    // Saved segment summaries can include prose beyond the selected chapter.
    const userMessage = _promptUtil.craftBookPrompt(
      template.promptBuilder.chapterSummarizer, template, book, null, false,
      { currentChapter: chapterContent },
    );

    try {
      const cleaned = await streamAiRequest(
        {
          feature: 'chapterSummarizer',
          systemMessage: template.promptBuilder.chapterSummarizerSystem,
          messages: [{ role: 'user', content: userMessage }],
          logContext: { feature: 'Chapter summarizer', bookId: book.bookId, bookName: book.name },
        },
        {
          onChunk: (chunk) => {
            setValues(prev => ({ ...prev, summary: prev.summary + chunk }));
          },
        },
      );
      setValues(prev => ({ ...prev, summary: cleaned, summaryLoading: false }));
    } catch (err) {
      const envelope = err instanceof AiStreamError ? err.envelope : undefined;
      const message = err instanceof Error ? err.message : 'AI request failed';
      showAlert(message, { type: 'error', detail: formatErrorDetail(envelope) });
      setValues(prev => ({ ...prev, summaryLoading: false }));
    }
  }

  return (
    <Modal
      title="Wrap-Up Chapter"
      centered
      open={true}
      onOk={async () => {
        if(_util.isNullOrWhitespace(values.chapterName) || _util.isNullOrWhitespace(values.summary)) {
          showAlert('Chapter Name and Chapter Summary cannot be empty.');
          return;
        }

        await props.onSave(
          segments.map(s => s.id),
          {
            id: new Date().getTime().toString(),
            title: values.chapterName,
            summary: values.summary,
          }
        );
      }}
      onCancel={() => props.onClose()}
      width={1200}
    >
      <div className=' w-full mb-2'>
        <Input
          className=' w-full'
          placeholder='Chapter Name'
          value={values.chapterName}
          onChange={(e) => setValues(prev => ({
            ...prev,
            chapterName: e.target.value,
          }))}
        />
      </div>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        <div>
          <Textarea
            className="w-full"
            value={chapterContent}
            rows={20}
            readOnly
          />
        </div>
        <div>
          <Textarea
            disabled={values.summaryLoading}
            className="w-full"
            value={values.summary}
            onChange={(e) => setValues(prev => ({ ...prev, summary: e.target.value }))}
            rows={20}
          />
        </div>
        <div className="md:col-span-2">
          <div className='flex w-full gap-2'>
            <Button
              disabled={values.summaryLoading}
              onClick={handleGenerateSummary}
              className='w-40'
              variant="primary"
            >
              {values.summaryLoading ? 'Loading...' : 'Generate Summary'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
