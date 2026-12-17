import { lazy, Suspense, useCallback, useState } from 'react'
import { CARS, TRAFFIC_CARS } from '../../../components/city/cars'
import { MODELS_VERSION } from '../../../components/person/people'
import './cars.css'

// The admin's car gallery: every car model of the 3D street, one at a time on a turntable.

const CarViewer = lazy(() => import('./CarViewer'))

const traffic = new Set<string>(TRAFFIC_CARS)

export function CarsPage() {
  const [index, setIndex] = useState(0)
  const [loadedUrl, setLoadedUrl] = useState('')
  const car = CARS[index]!
  const url = `/car/${car.file}.glb?v=${MODELS_VERSION}`
  const onReady = useCallback(() => setLoadedUrl(url), [url])
  const step = (d: number) => setIndex((i) => (i + d + CARS.length) % CARS.length)

  return (
    <div className="adm-page cars-page">
      <header className="adm-page__head">
        <div>
          <h1>מכוניות</h1>
          <p>כל המכוניות של הרחוב התלת־ממדי. גררו כדי לסובב.</p>
        </div>
      </header>

      <section className="adm-card cars-stage">
        <div className="cars-stage__view">
          <Suspense fallback={null}>
            <CarViewer url={url} onReady={onReady} />
          </Suspense>
          {loadedUrl !== url && <div className="cars-stage__loading">טוען את הדגם…</div>}
        </div>
        <div className="cars-stage__bar">
          <button type="button" className="btn btn--ghost" onClick={() => step(-1)} aria-label="המכונית הקודמת">
            →
          </button>
          <div className="cars-stage__name">
            <strong>{car.name}</strong>
            <span>
              מכונית {index + 1} מתוך {CARS.length}
            </span>
            <span>
              {car.from === 0 ? 'מההתחלה' : <>אחרי <bdi>{Math.round(car.from * 100)}%</bdi> מהתוכנית</>}
              {traffic.has(car.file) ? ' · נוסעת גם ברחוב' : ''}
            </span>
          </div>
          <button type="button" className="btn btn--ghost" onClick={() => step(1)} aria-label="המכונית הבאה">
            ←
          </button>
        </div>
      </section>

      <div className="cars-list" role="list">
        {CARS.map((c, i) => (
          <button key={c.file} type="button" role="listitem" className={`cars-chip${i === index ? ' is-on' : ''}`} aria-current={i === index} onClick={() => setIndex(i)}>
            {c.name}
          </button>
        ))}
      </div>
    </div>
  )
}
