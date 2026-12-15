import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { Icon } from '../../components/Icon'
import { api, errorMessage } from '../../lib/api'
import type { CoachReviewPage } from '../../lib/coachReview'
import { CoachReviewCard } from './CoachReviewCard'

// The coach's published review of one work (the link in the WhatsApp draft points here).
export function ReviewPage() {
  const { id = '' } = useParams()
  const [review, setReview] = useState<CoachReviewPage | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api<{ review: CoachReviewPage }>(`/me/reviews/${id}`)
      .then((r) => setReview(r.review))
      .catch((err) => setError(errorMessage(err)))
  }, [id])
  if (error) {
    return (
      <div className="alert alert--error" role="alert">
        <Icon name="alert" size={18} /> {error}
      </div>
    )
  }
  if (!review) {
    return (
      <div className="page-loader">
        <span className="spinner" />
      </div>
    )
  }
  return (
    <div className="crv-page">
      <CoachReviewCard review={review} />
    </div>
  )
}
