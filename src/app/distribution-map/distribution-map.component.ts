/// <reference types="@types/googlemaps" />
import chart from 'chart.js'
import { Component, OnInit, ViewChild, OnDestroy } from '@angular/core'

import { DialogService, DestroyHelper } from '../select-popup/dialog'
import { polygonContains } from '../shared/googleApiHelpers'
import { PolygonSketch } from './polygon-sketch'

import { Route } from '@angular/router'

import { remult } from 'remult'

import {
  DataAreaSettings,
  GridButton,
  InputField
} from '../common-ui-elements/interfaces'
import { BusyService } from '../common-ui-elements'

import { distCenterAdminGuard } from '../auth/guards'
import { Roles } from '../auth/roles'

import { HelpersBase } from '../helpers/helpers'
import MarkerClusterer from '@google/markerclustererplus'
import { ActiveFamilyDeliveries } from '../families/FamilyDeliveries'

import {
  UpdateDistributionCenter,
  NewDelivery,
  UpdateDeliveriesStatus,
  UpdateCourier,
  DeleteDeliveries
} from '../family-deliveries/family-deliveries-actions'
import {
  UpdateAreaForDeliveries,
  updateGroupForDeliveries
} from '../families/familyActions'
import { Families } from '../families/families'
import { ApplicationSettings } from '../manage/ApplicationSettings'
import { use } from '../translate'

import {
  deliveryOnMap,
  DistributionMapController,
  infoOnMap,
  statusClass,
  Statuses
} from './distribution-map.controller'
import { BaseChartDirective } from 'ng2-charts'
import { PieHelper } from '../delivery-follow-up/pie-helper'

@Component({
  selector: 'app-distribution-map',
  templateUrl: './distribution-map.component.html',
  styleUrls: ['./distribution-map.component.scss']
})
export class DistributionMap implements OnInit, OnDestroy {
  showChart = true
  constructor(
    private dialog: DialogService,
    busy: BusyService,
    public settings: ApplicationSettings
  ) {
    dialog.onStatusChange(() => {
      busy.donotWait(async () => {
        await this.refreshDeliveries()
      })
    }, this.destroyHelper)

    this.dialog.onDistCenterChange(async () => {
      this.clearMap()
      this.bounds = new google.maps.LatLngBounds()
      await this.refreshDeliveries()
      this.map.fitBounds(this.bounds)
    }, this.destroyHelper)
  }
  showHelper = false
  private clearMap() {
    this.stopDrawing()
    for (const f of this.dict.values()) {
      f.marker.setMap(null)
    }
    this.selectedDeliveries = []
    this.dict = new Map<string, infoOnMap>()
    if (this.activePolygon) {
      this.activePolygon.setMap(null)
      this.activePolygon = undefined
    }
  }
  buttons: GridButton[] = [
    ...[
      new UpdateAreaForDeliveries(),
      new UpdateDistributionCenter(),
      new UpdateCourier(),
      new updateGroupForDeliveries(),
      new NewDelivery(),
      new UpdateDeliveriesStatus(),
      new DeleteDeliveries()
    ].map((a) =>
      a.gridButton({
        afterAction: async () => await this.refreshDeliveries(),
        ui: this.dialog,
        userWhere: () => ({ id: this.selectedDeliveries.map((x) => x.id) }),
        settings: this.settings
      })
    )
  ]

  hasVisibleButtons() {
    return this.buttons.find((x) => !x.visible || x.visible())
  }

  destroyHelper = new DestroyHelper()
  ngOnDestroy(): void {
    this.stopDrawing()
    this.destroyHelper.destroy()
  }
  static route: Route = {
    path: 'addresses',
    component: DistributionMap,
    canActivate: [distCenterAdminGuard]
  }

  gridView = true
  drawing = false
  selectedDeliveries: infoOnMap[] = []
  calcSelectedDeliveries() {
    this.selectedDeliveries = []
    if (!this.activePolygon || this.drawing) return
    for (const f of this.dict.values()) {
      if (f.marker.getVisible() && f.marker.getMap()) {
        if (polygonContains(this.activePolygon, f.marker.getPosition())) {
          this.selectedDeliveries.push(f)
        }
      }
    }
  }
  selectDeliveries() {
    this.stopDrawing()
    this.activePolygon?.setMap(null)
    this.selectedDeliveries = []
    this.drawing = true
    this.activePolygon = new google.maps.Polygon({
      map: this.map,
      clickable: false
    })
    this.sketch = new PolygonSketch<google.maps.LatLng>((point) => {
      this.activePolygon.getPath().push(point)
      this.sketchMarkers.push(
        new google.maps.Marker({
          map: this.map,
          position: point,
          clickable: false,
          icon: { path: google.maps.SymbolPath.CIRCLE, scale: 4 }
        })
      )
    })
    // clicks on a delivery should add a point, and not open its details
    this.setDeliveriesClickable(false)
    this.map.setOptions({ disableDoubleClickZoom: true })
    this.sketchListeners = [
      this.map.addListener('click', (e: google.maps.MouseEvent) =>
        this.sketch.click(e.latLng)
      ),
      this.map.addListener('dblclick', (e: google.maps.MouseEvent) => {
        if (this.sketch.doubleClick(e.latLng)) this.finishDrawing()
      })
    ]
  }
  finishDrawing() {
    this.sketch.flush()
    this.stopDrawing()
    this.activePolygon.setOptions({ editable: true, clickable: true })
    for (const event of ['set_at', 'insert_at', 'remove_at'])
      this.activePolygon
        .getPath()
        .addListener(event, () => this.calcSelectedDeliveries())
    this.calcSelectedDeliveries()
  }
  private stopDrawing() {
    if (!this.drawing) return
    this.drawing = false
    this.sketch.cancelPending()
    this.sketchListeners.forEach((l) => l.remove())
    this.sketchMarkers.forEach((m) => m.setMap(null))
    this.sketchMarkers = []
    this.setDeliveriesClickable(true)
    this.map.setOptions({ disableDoubleClickZoom: false })
  }
  private setDeliveriesClickable(clickable: boolean) {
    for (const f of this.dict.values()) f.marker.setClickable(clickable)
  }
  sketch: PolygonSketch<google.maps.LatLng>
  private sketchListeners: google.maps.MapsEventListener[] = []
  private sketchMarkers: google.maps.Marker[] = []
  activePolygon: google.maps.Polygon

  mapVisible = true
  mapInit = false
  bounds = new google.maps.LatLngBounds()
  dict = new Map<string, infoOnMap>()
  async test() {
    var mapProp: google.maps.MapOptions = {
      center: new google.maps.LatLng(32.3215, 34.8532),
      zoom: 13,
      mapTypeId: google.maps.MapTypeId.ROADMAP
    }
    if (!this.mapInit) {
      this.dict = new Map<string, infoOnMap>()
      this.bounds = new google.maps.LatLngBounds()
      this.map = new google.maps.Map(this.gmapElement.nativeElement, mapProp)
      // var r = new google.maps.Rectangle({
      //   map: this.map,
      //   fillColor: '#FF0000',
      //   fillOpacity: 0.35,
      //   bounds: {
      //     west: 34.2654333839,
      //     south: 29.5013261988,
      //     east: 35.8363969256,
      //     north: 33.2774264593
      //   }
      // });
      this.mapInit = true
      await this.refreshDeliveries()
      this.map.fitBounds(this.bounds)
    }

    this.mapVisible = !this.mapVisible
  }
  statuses = new Statuses(this.settings)
  selectedStatus: statusClass
  filterCourier = new InputField<HelpersBase>({
    valueType: HelpersBase,
    caption: this.settings.lang.volunteer,
    valueChange: () => this.refreshDeliveries(),
    clickWithTools: async (_, __, ui) =>
      ui.selectHelper({
        onSelect: (s) => (this.filterCourier.value = s),
        filter: { allDeliveires: { '>': 0 } }
      })
  })

  filterArea = new InputField<string>({
    caption: use.language.filterRegion,
    defaultValue: () => use.language.allRegions,
    valueChange: () => this.refreshDeliveries(),

    valueList: async () =>
      remult.isAllowed(Roles.admin)
        ? await Families.getAreas().then((areas) => [
            { caption: use.language.allRegions, id: use.language.allRegions },
            ...areas.map((x) => ({
              caption: x.area + ' - ' + x.count,
              id: x.area
            }))
          ])
        : []
  })
  area = new DataAreaSettings()
  overviewMap = false

  async refreshDeliveries() {
    let allInAlll = false
    let deliveries: deliveryOnMap[]
    if (remult.isAllowed(Roles.overview)) {
      this.overviewMap = true
      deliveries = await DistributionMapController.GetLocationsForOverview()
      allInAlll = true
    } else
      deliveries = await DistributionMapController.GetDeliveriesLocation(
        false,
        undefined,
        undefined,
        this.dialog.distCenter,
        this.filterArea.value != use.language.allRegions
          ? this.filterArea.value
          : undefined
      )
    this.statuses.statuses.forEach((element) => {
      element.value = 0
    })
    this.area = new DataAreaSettings({
      fields: () => [[this.filterCourier, this.filterArea]]
    })
    let markers: google.maps.Marker[] = []
    let newIds = new Map<string, boolean>()
    deliveries.forEach((f) => {
      newIds.set(f.id, true)
      let familyOnMap = this.dict.get(f.id)
      let isnew = false
      if (!familyOnMap) {
        isnew = true
        familyOnMap = {
          marker: new google.maps.Marker({
            position: { lat: f.lat, lng: f.lng },
            clickable: !this.drawing
          }),
          prevStatus: undefined,
          prevCourier: undefined,
          id: f.id
        }
        this.dict.set(f.id, familyOnMap)
        markers.push(familyOnMap.marker)

        if (!allInAlll)
          google.maps.event.addListener(
            familyOnMap.marker,
            'click',
            async () => {
              let fd = await remult
                .repo(ActiveFamilyDeliveries)
                .findId(familyOnMap.id)
              await fd.showDetailsDialog({
                onSave: async () => {
                  familyOnMap.marker.setMap(null)
                  this.dict.delete(f.id)
                  this.refreshDeliveries()
                },
                ui: this.dialog
              })
            }
          )
      } else {
        familyOnMap.marker.setPosition({ lat: f.lat, lng: f.lng })
      }

      let status: statusClass = this.statuses.getBy(f.status, f.courier)

      if (status) status.value++

      if (
        status != familyOnMap.prevStatus ||
        f.courier != familyOnMap.prevCourier
      ) {
        familyOnMap.marker.setIcon(status.icon)

        if (!isnew) {
          familyOnMap.marker.setAnimation(google.maps.Animation.DROP)
          setTimeout(() => {
            familyOnMap.marker.setAnimation(null)
          }, 1000)
        }
        familyOnMap.prevStatus = status
        familyOnMap.prevCourier = f.courier
      }
      familyOnMap.marker.setVisible(
        (!this.selectedStatus || this.selectedStatus == status) &&
          (!this.filterCourier.value ||
            this.filterCourier.value.id == familyOnMap.prevCourier)
      )

      familyOnMap.marker.setLabel(
        this.showHelper && f.courierName ? f.courierName + '...' : ''
      )

      this.bounds.extend(familyOnMap.marker.getPosition())
    })
    for (const id of this.dict.keys()) {
      if (!newIds.get(id)) {
        let f = this.dict.get(id)
        f.marker.setMap(null)
        this.dict.delete(id)
      }
    }
    if (allInAlll || markers.length > 10000)
      var x = new MarkerClusterer(this.map, markers, {
        //imagePath: 'https://developers.google.com/maps/documentation/javascript/examples/markerclusterer/m',
        imagePath: 'http://localhost:4200/assets/test',
        clusterClass: 'map-cluster',
        minimumClusterSize: 13,
        averageCenter: true,
        styles: [
          {
            textColor: 'black',
            //  url: '/assets/test0.png',
            height: 17,
            width: 50,

            anchorText: [2, 0]
          }
        ],
        calculator: (m, x) => ({
          index: 2,
          text: m.length.toString(),
          title: m.length.toString() + 'title'
        }),
        gridSize: 40
      })
    else {
      for (const m of markers) {
        m.setMap(this.map)
      }
    }
    this.updateChart()
    this.calcSelectedDeliveries()
  }

  @ViewChild('gmap', { static: true }) gmapElement: any
  map: google.maps.Map
  async ngOnInit() {
    this.test()
  }
  first = true
  @ViewChild(BaseChartDirective) chart: BaseChartDirective | undefined
  pie = new PieHelper({
    click: (index) => {
      this.selectedStatus = this.statuses.statuses[index]
      this.refreshDeliveries()
    }
  })

  updateChart() {
    this.pie.reset()

    this.statuses.statuses.forEach((s) => {
      this.pie.add(s.name + ' ' + s.value, s.value, s.color)
    })
    this.chart?.update()
  }
}
