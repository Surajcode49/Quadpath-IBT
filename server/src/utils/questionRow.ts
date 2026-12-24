import path from 'path';

export const QUESTION_COLUMNS =
  'q.id, q.section_id, q.text, q.image_path, q.option_a, q.option_b, q.option_c, q.option_d, q.option_a_image, q.option_b_image, q.option_c_image, q.option_d_image, q.correct';

export const QUESTION_ORDER = 'ORDER BY COALESCE(s.order_index, 999), q.seq ASC';

export function imageUrl(name: string | null): string | null {
  return name ? `/uploads/questions/${path.basename(name)}` : null;
}

export function rowToQuestion(r: any, withAnswer: boolean) {
  return {
    id: r.id,
    sectionId: r.section_id,
    text: r.text,
    imageUrl: imageUrl(r.image_path),
    options: [r.option_a, r.option_b, r.option_c, r.option_d],
    optionImages: [r.option_a_image, r.option_b_image, r.option_c_image, r.option_d_image].map(imageUrl),
    ...(withAnswer ? { correct: r.correct } : {}),
  };
}
