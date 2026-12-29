'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Template, Book } from '@/types';
import { useFetcher } from '@/components/FetcherProvider';
import { ConfirmPopover } from '@/components/ConfirmPopover';
import Cover from '@/app/_components/Cover';
import { Quill } from '@/app/_components/Brand';
import { Button } from '@/components/Button';
import { partitionTemplateItems } from '@/app/templates/_components/templateItems';

export default function TemplateList() {
  const pendingRef = useRef(new Set<string>());
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [statusError, setStatusError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [expandedTemplates, setExpandedTemplates] = useState<Set<string>>(new Set());
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [booksLoading, setBooksLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const { fetcher } = useFetcher();
  const router = useRouter();

  useEffect(() => {
    const fetchTemplates = async () => {
      try {
        setTemplatesLoading(true);
        const data = await fetcher<Template[]>('/api/templates', {
          errorMessage: 'Failed to fetch templates',
        });
        setTemplates(data);
      } catch {
      } finally {
        setTemplatesLoading(false);
      }
    };

    const fetchBooks = async () => {
      try {
        setBooksLoading(true);
        const data = await fetcher<Book[]>('/api/books?select=bookId,name,templateId,isActive', {
          errorMessage: 'Failed to fetch books',
        });
        setBooks(data);
      } catch {
      } finally {
        setBooksLoading(false);
      }
    };

    fetchTemplates();
    fetchBooks();
  }, [fetcher, refreshKey]);

  const toggleExpand = (templateId: string) => {
    setExpandedTemplates(prev => {
      const next = new Set(prev);
      if (next.has(templateId)) {
        next.delete(templateId);
      } else {
        next.add(templateId);
      }
      return next;
    });
  };

  const handleDelete = async (templateId: string) => {
    try {
      await fetcher(`/api/templates/${templateId}`, {
        method: 'DELETE',
        errorMessage: 'Failed to delete template',
      });
      setRefreshKey((prev) => prev + 1);
    } catch {
      return false;
    }
  };
  const handleCreateBook = async (templateId: string) => {
    try {
      const result = await fetcher<{ bookId: string }>('/api/books', {
        method: 'POST',
        body: JSON.stringify({ templateId }),
        errorMessage: 'Failed to create book',
      });
      
      if (result && result.bookId) {
        router.push(`/book/${result.bookId}`);
      }
    } catch {
      // Error is handled by fetcher or ignored
    }
  };
  const handleStatus = async (kind: 'templates' | 'books', id: string, isActive: boolean) => {
    const key = `${kind}:${id}`;
    if (pendingRef.current.has(key)) return;
    pendingRef.current.add(key);
    setPending(new Set(pendingRef.current));
    setStatusError(null);
    try {
      const result = await fetcher<{ isActive: boolean }>(`/api/${kind}/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive }),
        errorMessage: 'Failed to update status',
      });
      if (kind === 'templates') {
        setTemplates(previous => previous.map(item => item.templateId === id ? { ...item, isActive: result.isActive } : item));
      } else {
        setBooks(previous => previous.map(item => item.bookId === id ? { ...item, isActive: result.isActive } : item));
      }
    } catch {
      setStatusError('Failed to update status. Please try again.');
    } finally {
      pendingRef.current.delete(key);
      setPending(new Set(pendingRef.current));
    }
  };

  const statusButton = (kind: 'templates' | 'books', id: string, isActive?: boolean) => (
    <Button variant="outline" size="small" disabled={pending.has(`${kind}:${id}`)}
      onClick={() => handleStatus(kind, id, isActive === false)}>
      {pending.has(`${kind}:${id}`) ? 'Saving...' : isActive === false ? 'Reactivate' : 'Deactivate'}
    </Button>
  );

  const renderBook = (book: Book, hiddenByTemplate = false) => (
    <li key={book.bookId} className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <Link href={`/book/${book.bookId}`} className="text-primary hover:underline text-sm">
          {book.name || 'Untitled'}
        </Link>
        <small className="ml-2 text-muted-foreground">{book.bookId}</small>
        {book.isActive === false && <span className="ml-2 text-xs text-muted-foreground">Inactive</span>}
        {hiddenByTemplate && book.isActive !== false && (
          <span className="ml-2 text-xs text-muted-foreground">Hidden while template is inactive</span>
        )}
      </div>
      {statusButton('books', book.bookId, book.isActive)}
    </li>
  );

  const renderTemplate = (template: Template, inactive = false) => {
    const templateBooks = books.filter(book => book.templateId === template.templateId && (inactive || book.isActive !== false));
    return (
      <article key={template.templateId} className="volume">
        <div className="volume-main">
          <button onClick={() => toggleExpand(template.templateId!)}
            aria-label={`Toggle books for ${template.name}`} aria-expanded={expandedTemplates.has(template.templateId!)}
            className="volume-toggle">
            <span className="mini-cover"><Cover name={template.name} url={template.imageUrl} /></span>
            <span className="min-w-0">
              <span className="volume-title">{template.name}</span>
              <span className="text-sm text-muted-foreground">
                {inactive && 'Inactive · '}{templateBooks.length} {templateBooks.length === 1 ? 'book' : 'books'}
                <span aria-hidden="true" className="ml-2 text-primary">{expandedTemplates.has(template.templateId!) ? '▴' : '▾'}</span>
              </span>
            </span>
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <Link className="edit-link" href={`/templates/${template.templateId}`}>Edit</Link>
            {statusButton('templates', template.templateId!, template.isActive)}
            <ConfirmPopover message="Are you sure you want to delete this template?" confirmLabel="Delete"
              onConfirm={() => handleDelete(template.templateId!)}>
              <Button variant="ghost" size="small" disabled={pending.has(`templates:${template.templateId}`)}
                className="delete-template">Delete</Button>
            </ConfirmPopover>
          </div>
        </div>
        {expandedTemplates.has(template.templateId!) && (
          <div className="volume-books">
            <p className="mb-3 text-xs text-muted-foreground">Template ID {template.templateId}</p>
            <div className="flex justify-between items-center mb-2">
              <h3 className="font-semibold text-sm text-muted-foreground">Books</h3>
              <Button variant="outline" size="small" disabled={inactive || pending.has(`templates:${template.templateId}`)}
                onClick={() => handleCreateBook(template.templateId!)}>New Book</Button>
            </div>
            {booksLoading ? <p className="text-sm text-muted-foreground">Loading books...</p> : (
              <ul className="space-y-2">
                {templateBooks.map(book => renderBook(book, inactive))}
                {templateBooks.length === 0 && <li className="text-sm text-muted-foreground italic">{inactive ? 'No books created yet.' : 'No active books.'}</li>}
              </ul>
            )}
          </div>
        )}
      </article>
    );
  };

  if (templatesLoading) return <div role="status" className="skeleton h-32 rounded-xl" aria-label="Loading templates" />;
  const { activeTemplates, inactiveTemplates, inactiveBooks } = partitionTemplateItems(templates, books);
  return (
    <div>
      <div className="studio-heading">
        <h1>Templates</h1>
        <Link className="studio-create" href="/templates/new"><Quill />Create New Template</Link>
      </div>
      {statusError && <p role="alert" className="mb-4 text-red-500">{statusError}</p>}
      {templates.length === 0 ? <div className="empty-shelf">
        <h2>Start your collection</h2>
        <p>Turn an idea into a template or <Link href="/">explore the public stories</Link>.</p>
      </div> : activeTemplates.map(template => renderTemplate(template))}
      {(inactiveTemplates.length > 0 || inactiveBooks.length > 0) && (
        <section aria-label="Inactive" className="mt-10">
          <h2 className="text-xl font-semibold text-secondary mb-4">Inactive</h2>
          {inactiveTemplates.map(template => renderTemplate(template, true))}
          {inactiveBooks.length > 0 && (
            <div className="volume mt-4">
              <h3 className="font-semibold mb-2">Inactive books from active templates</h3>
              <ul className="space-y-3">{inactiveBooks.map(book => (
                <li key={book.bookId}>
                  <p className="text-xs text-muted-foreground mb-1">Template: {templates.find(template => template.templateId === book.templateId)?.name ?? book.templateId}</p>
                  <ul>{renderBook(book)}</ul>
                </li>
              ))}</ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
