/// <reference types="@types/googlemaps" />
import chart from 'chart.js'
import { Component, OnInit, ViewChild, OnDestroy } from '@angular/core'

import { DialogService, DestroyHelper } from '../select-popup/dialog'
import { polygonContains } from '../shared/googleApiHelpers'
import { MIN_POLYGON_POINTS, PolygonSketch } from './polygon-sketch'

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
    if (!this.activePolygon) return
    for (const f of this.dict.values()) {
      if (f.marker.getVisible() && f.marker.getMap()) {
        if (polygonContains(this.activePolygon, f.marker.getPosition())) {
          this.selectedDeliveries.push(f)
        }
      }
    }
  }
  selectDeliveries() {
    this.drawing = true
    this.stopDrawing(false)
    if (this.activePolygon) {
      this.activePolygon.setMap(null)
      this.activePolygon = undefined
    }
    this.selectedDeliveries = []
    this.sketch = new PolygonSketch<google.maps.LatLng>((point) =>
      this.addDrawVertex(point)
    )
    this.map.setOptions({ disableDoubleClickZoom: true })
    this.drawListeners.push(
      this.map.addListener('click', (event: google.maps.MapMouseEvent) => {
        if (!this.drawing || !event.latLng) return
        this.sketch.click(event.latLng)
      }),
      this.map.addListener('dblclick', (event: google.maps.MapMouseEvent) => {
        if (!this.drawing || !event.latLng) return
        if (this.sketch.doubleClick(event.latLng)) this.finishDrawing()
      })
    )
  }
  private addDrawVertex(latLng: google.maps.LatLng) {
    if (!this.activePolygon) {
      this.activePolygon = new google.maps.Polygon({
        map: this.map,
        paths: [latLng],
        editable: false,
        clickable: false
      })
      return
    }
    this.activePolygon.getPath().push(latLng)
  }
  private finishDrawing() {
    const path = this.activePolygon?.getPath()
    if (!this.activePolygon || !path || path.getLength() < MIN_POLYGON_POINTS)
      return
    this.activePolygon.setOptions({ editable: true, clickable: true })
    this.drawing = false
    this.calcSelectedDeliveries()
    this.activePolygon.addListener('mouseup', () => {
      this.calcSelectedDeliveries()
    })
    const update = () => this.calcSelectedDeliveries()
    path.addListener('set_at', update)
    path.addListener('insert_at', update)
    path.addListener('remove_at', update)
    this.stopDrawing(false)
  }
  private stopDrawing(resetDrawingFlag = true) {
    this.sketch?.dispose()
    for (const listener of this.drawListeners) listener.remove()
    this.drawListeners = []
    this.map?.setOptions({ disableDoubleClickZoom: false })
    if (resetDrawingFlag) this.drawing = false
  }
  activePolygon: google.maps.Polygon
  private sketch: PolygonSketch<google.maps.LatLng>
  private drawListeners: google.maps.MapsEventListener[] = []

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
            position: { lat: f.lat, lng: f.lng }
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
